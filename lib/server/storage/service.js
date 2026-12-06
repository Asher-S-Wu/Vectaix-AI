import crypto from "node:crypto";
import path from "node:path";
import { access, lstat, mkdir, opendir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { constants as fsConstants, createReadStream, createWriteStream } from "node:fs";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import StoredFile from "@/models/StoredFile";
import WorkspaceDocument from "@/models/WorkspaceDocument";
import { getStorageFilesRoot, getStorageRoot } from "@/lib/server/storage/config";
import { normalizeFileId } from "@/lib/shared/fileIds";
import { assertMediaWriteLeaseActive } from "@/lib/media/server/userOperationLeases";

const DAY_MS = 24 * 60 * 60 * 1000, USER_DIR_RE = /^[0-9a-f]{24}$/i, UUID_SRC = "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const FINAL_FILE_RE = new RegExp(`^(${UUID_SRC})$`, "i"), TEMP_FILE_RE = new RegExp(`^(${UUID_SRC})\\.(${UUID_SRC})\\.tmp$`, "i");
const uniqueIds = (ids) => [...new Set((Array.isArray(ids) ? ids : []).map(normalizeFileId).filter(Boolean))];
const safeUserSegment = (uid) => { const v = String(uid || "").trim(); if (!USER_DIR_RE.test(v)) throw new Error("无效的用户文件目录"); return v.toLowerCase(); };
const resolveStorageKey = (key) => { const root = getStorageFilesRoot(), res = path.resolve(root, String(key || "")), rel = path.relative(root, res); if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) throw new Error("非法的存储路径"); return res; };

export { normalizeFileId };
export const buildStoredFileUrl = (fileId) => { const id = normalizeFileId(fileId); return id ? `/api/files/${id}` : ""; };
export const getStoredFileAbsolutePath = (file) => { if (!file?.storageKey) throw new Error("文件缺少存储路径"); return resolveStorageKey(file.storageKey); };
export const readStoredFileBuffer = (file) => readFile(getStoredFileAbsolutePath(file));
export const createStoredFileReadStream = (file, options) => createReadStream(getStoredFileAbsolutePath(file), options);
export const findOwnedStoredFile = async ({ userId, fileId }) => { const id = normalizeFileId(fileId); return id && userId ? StoredFile.findOne({ fileId: id, userId }) : null; };
export async function ensureStorageReady() {
  const root = getStorageRoot(), filesRoot = getStorageFilesRoot();
  await mkdir(filesRoot, { recursive: true });
  await Promise.all([access(root, fsConstants.R_OK | fsConstants.W_OK), access(filesRoot, fsConstants.R_OK | fsConstants.W_OK)]);
  return { root, filesRoot };
}
export function serializeStoredFile(file) {
  const f = typeof file?.toObject === "function" ? file.toObject() : file;
  if (!f?.fileId) return null;
  return { fileId: f.fileId, url: buildStoredFileUrl(f.fileId), name: f.originalName, mimeType: f.mimeType, size: Number(f.size) || 0, extension: f.extension, category: f.category, ...(Number.isFinite(f.videoDuration) ? { videoDuration: f.videoDuration } : {}) };
}
export function collectStoredFileIds(messages) {
  const ids = new Set();
  for (const m of Array.isArray(messages) ? messages : []) for (const p of Array.isArray(m?.parts) ? m.parts : []) for (const id of [normalizeFileId(p?.inlineData?.fileId), normalizeFileId(p?.fileData?.fileId)]) if (id) ids.add(id);
  return [...ids];
}

async function storeWithTemp(opts, writeTemp) {
  await ensureStorageReady();
  const fileId = crypto.randomUUID(), seg = safeUserSegment(opts.userId), storageKey = `${seg}/${fileId}`;
  const finalPath = resolveStorageKey(storageKey), tmp = `${finalPath}.${crypto.randomUUID()}.tmp`, { signal, mediaWriteLease, assertWriteCommitAllowed } = opts;
  await mkdir(path.join(getStorageFilesRoot(), seg), { recursive: true });
  let dbAttempted = false;
  const checkAbort = () => { if (signal?.aborted) throw signal.reason || Object.assign(new Error("文件写入已中止"), { name: "AbortError" }); };
  const assertCommit = async () => { checkAbort(); if (mediaWriteLease) await assertMediaWriteLeaseActive(mediaWriteLease); if (assertWriteCommitAllowed) await assertWriteCommitAllowed(); checkAbort(); };
  try {
    const size = await writeTemp(tmp, assertCommit);
    await assertCommit(); await rename(tmp, finalPath); await assertCommit();
    dbAttempted = true;
    const doc = await StoredFile.create({ fileId, userId: opts.userId, storageKey, originalName: String(opts.originalName || fileId).slice(0, 200), mimeType: opts.mimeType, size, extension: opts.extension, category: opts.category, kind: opts.kind, ownerType: opts.ownerType ?? "temporary", ownerId: opts.ownerId ? String(opts.ownerId) : null });
    await assertCommit();
    return doc;
  } catch (e) {
    await Promise.all([rm(tmp, { force: true }).catch(() => {}), rm(finalPath, { force: true }).catch(() => {}), dbAttempted && StoredFile.deleteOne({ fileId, storageKey, userId: opts.userId }).catch(() => {})]);
    throw e;
  }
}
export async function createStoredFile(opts) {
  const { input } = opts, buf = Buffer.isBuffer(input) ? input : input instanceof ArrayBuffer ? Buffer.from(new Uint8Array(input)) : input instanceof Uint8Array ? Buffer.from(input) : null;
  if (!buf?.length) throw new Error(buf ? "文件内容为空" : "无效的文件内容");
  return storeWithTemp(opts, async (tmp) => { await writeFile(tmp, buf, { flag: "wx", mode: 0o600 }); return buf.length; });
}
export async function createStoredFileFromWebStream(opts) {
  const { input, maxBytes = null, signal, validateTemporaryFileBeforeCommit } = opts;
  if (!input || typeof input.getReader !== "function") throw new Error("无效的流式文件内容");
  const limit = Number.isFinite(maxBytes) && maxBytes > 0 ? Math.floor(maxBytes) : null, tooLarge = () => Object.assign(new Error("文件大小超过允许上限"), { status: 413 });
  return storeWithTemp(opts, async (tmp, assertCommit) => {
    let received = 0;
    const streams = [Readable.fromWeb(input), ...(limit ? [new Transform({ transform(c, _, cb) { (received += c.length) > limit ? cb(tooLarge()) : cb(null, c); } })] : []), createWriteStream(tmp, { flags: "wx", mode: 0o600 })];
    await (signal ? pipeline(...streams, { signal }) : pipeline(...streams));
    await assertCommit();
    const st = await stat(tmp);
    if (!st.isFile() || !st.size) throw new Error("文件内容为空");
    if (limit && st.size > limit) throw tooLarge();
    if (validateTemporaryFileBeforeCommit) { await assertCommit(); await validateTemporaryFileBeforeCommit({ absolutePath: tmp, size: st.size }); }
    return st.size;
  });
}

export async function bindStoredFiles({ userId, fileIds, ownerType, ownerId }) {
  const ids = uniqueIds(fileIds);
  if (!ids.length) return [];
  const files = await StoredFile.find({ fileId: { $in: ids }, userId }), oid = String(ownerId);
  if (files.length !== ids.length) throw new Error("附件不存在或无权访问");
  if (!files.every((f) => f.ownerType === "temporary" || (f.ownerType === ownerType && f.ownerId === oid))) throw new Error("附件已被其他内容占用");
  if ((await StoredFile.updateMany({ fileId: { $in: ids }, userId, $or: [{ ownerType: "temporary" }, { ownerType, ownerId: oid }] }, { $set: { ownerType, ownerId: oid } })).matchedCount !== ids.length) throw new Error("附件已被其他内容占用");
  return files;
}
export async function deleteStoredFileDocument(file) {
  if (!file) return;
  if (file.deepseekFiles?.length) await (await import("@/lib/server/deepseek/files")).deleteDeepSeekFiles(file);
  await rm(getStoredFileAbsolutePath(file), { force: true });
  await Promise.all([WorkspaceDocument.deleteOne({ userId: file.userId, fileId: file.fileId }), StoredFile.deleteOne({ _id: file._id })]);
}
async function deleteByQuery(query) { const files = await StoredFile.find(query); for (const f of files) await deleteStoredFileDocument(f); return files.length; }
export const deleteOwnedTemporaryFile = async (opts) => { const f = await findOwnedStoredFile(opts); if (f?.ownerType !== "temporary") return false; await deleteStoredFileDocument(f); return true; };
export const deleteStoredFilesByOwner = ({ userId, ownerType, ownerId }) => deleteByQuery({ userId, ownerType, ownerId: String(ownerId) });
export const deleteStoredFilesByIds = ({ userId, fileIds, ownerType, ownerId }) => { const ids = uniqueIds(fileIds); return ids.length ? deleteByQuery({ userId, fileId: { $in: ids }, ownerType, ownerId: String(ownerId) }) : 0; };
export const deleteAllStoredFilesForUser = async (userId) => { const n = await deleteByQuery({ userId }); await rm(path.join(getStorageFilesRoot(), safeUserSegment(userId)), { recursive: true, force: true }); return n; };
export const cleanupExpiredTemporaryFiles = (now = new Date()) => deleteByQuery({ ownerType: "temporary", createdAt: { $lt: new Date(now.getTime() - DAY_MS) } });

const logCleanupError = (fileId, e) => console.error("[Storage] orphan cleanup file failed", { fileId: normalizeFileId(fileId) || "", errorType: /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(e?.name || "") ? e.name : "Error", code: /^[A-Z][A-Z0-9_]{0,63}$/.test(e?.code || "") ? e.code : "STORAGE_CLEANUP_FAILED" });
export async function cleanupOrphanedStorageFiles(now = new Date()) {
  const cutoffMs = now.getTime() - DAY_MS, candidates = [];
  if (!Number.isFinite(cutoffMs)) throw new TypeError("存储清理时间无效");
  let deleted = 0;
  const flush = async () => {
    if (!candidates.length) return;
    const batch = candidates.splice(0), existing = new Set((await StoredFile.find({ fileId: { $in: batch.map((c) => c.fileId) } }).select("fileId").lean()).map((d) => String(d.fileId || "").toLowerCase()));
    for (const c of batch) if (!existing.has(c.fileId)) try { await rm(c.absolutePath, { force: true }); deleted++; } catch (e) { logCleanupError(c.fileId, e); }
  };
  for await (const u of await opendir(getStorageFilesRoot())) {
    if (!u.isDirectory() || !USER_DIR_RE.test(u.name)) continue;
    let dir;
    try { const p = resolveStorageKey(u.name), st = await lstat(p); if (!st.isDirectory() || st.isSymbolicLink()) continue; dir = await opendir(p); } catch (e) { logCleanupError("", e); continue; }
    for await (const e of dir) {
      const m = e.isFile() && (TEMP_FILE_RE.exec(e.name) || FINAL_FILE_RE.exec(e.name));
      if (!m) continue;
      const fileId = m[1].toLowerCase();
      try {
        const absolutePath = resolveStorageKey(`${u.name}/${e.name}`), st = await lstat(absolutePath);
        if (!st.isFile() || st.isSymbolicLink() || st.mtimeMs > cutoffMs) continue;
        if (m[2]) { await rm(absolutePath, { force: true }); deleted++; }
        else if (candidates.push({ fileId, absolutePath }) >= 500) await flush();
      } catch (err) { logCleanupError(fileId, err); }
    }
  }
  await flush(); return deleted;
}
