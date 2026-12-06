import path from "node:path";
import crypto from "node:crypto";
import { mkdir, rm, readFile, stat, open } from "node:fs/promises";
import { createReadStream, createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import mongoose from "mongoose";
import BackupJob from "@/models/BackupJob";
import BackupSchedule from "@/models/BackupSchedule";
import Conversation from "@/models/Conversation";
import WorkspaceProject from "@/models/WorkspaceProject";
import WorkspaceDocument from "@/models/WorkspaceDocument";
import StoredFile from "@/models/StoredFile";
import FileFolder from "@/models/FileFolder";
import UserSettings from "@/models/UserSettings";
import { inspectUploadedFile } from "@/lib/server/storage/fileInspection";
import { getStorageRoot } from "@/lib/server/storage/config";
import { getStoredFileAbsolutePath, createStoredFileFromWebStream, deleteStoredFileDocument } from "@/lib/server/storage/service";
import { workbenchError, requireObjectId, booleanField } from "@/lib/server/workbench/apiHelpers";
import { encryptSecret, decryptSecret } from "@/lib/server/security/secrets.mjs";
import { uploadRemoteFile } from "@/lib/server/integrations/remotes";
import { assertExternalToolsEnabled } from "@/lib/server/integrations/connections";
import { zipStream, extractZipFile } from "@/lib/server/skills/archive.mjs";
import { validatePreferences } from "@/lib/shared/preferences.mjs";
import { encryptBackup, decryptBackup, validatePassword } from "./crypto.mjs";
import { selectSections, safeSettings, safeConversation, rewriteReferences, nextScheduleRun, validateManifest, validateDependencies } from "./snapshot.mjs";

const root = () => path.join(getStorageRoot(), "backups");
const jobPath = (j) => path.join(root(), String(j.userId), `${j._id}.vxb`);
const take = (item, keys) => Object.fromEntries(keys.filter((k) => item[k] !== undefined).map((k) => [k, item[k]]));
const remoteTransfers = (globalThis.__vectaixRemoteBackupTransfers ??= new Map());
const finishJob = (job, fields) => Object.assign(job, fields, { completedAt: new Date() }).save();
export const stopRemoteBackupTransfers = (userId) => {
  for (const c of remoteTransfers.get(String(userId)) || []) c.abort(workbenchError("外部工具权限已关闭，远端备份上传已停止", 403));
};

async function uploadBackup(userId, options) {
  const controller = new AbortController(), key = String(userId);
  const transfers = remoteTransfers.get(key) ?? remoteTransfers.set(key, new Set()).get(key);
  transfers.add(controller);
  try {
    await assertExternalToolsEnabled(userId);
    return await uploadRemoteFile({ ...options, userId, signal: controller.signal });
  } catch (e) { throw controller.signal.aborted ? controller.signal.reason : e; }
  finally { transfers.delete(controller); if (!transfers.size) remoteTransfers.delete(key); }
}

async function beginJob(userId, selection, type = "backup", extra = {}) {
  await BackupJob.init();
  try { return await BackupJob.create({ userId, status: "running", type, selection, ...extra }); }
  catch (e) { if (e.code === 11000) throw workbenchError("已有备份或恢复任务正在进行，请完成后再操作", 409); throw e; }
}

async function snapshot(userId, selection) {
  const has = (k) => selection.includes(k);
  const [conversations, projects, files, settings, folders] = await Promise.all([
    has("conversations") ? Conversation.find({ userId }).lean() : [],
    has("projects") ? WorkspaceProject.find({ userId }).lean() : [],
    has("files") ? StoredFile.find({ userId, ownerType: { $ne: "temporary" } }).lean() : [],
    has("settings") ? UserSettings.findOne({ userId }).lean() : null,
    has("files") ? FileFolder.find({ userId }).lean() : [],
  ]);
  const documents = has("files") ? await WorkspaceDocument.find({ userId, fileId: { $in: files.map((f) => f.fileId) } }).lean() : [];
  const manifest = JSON.parse(JSON.stringify({
    format: "vrelay-backup", version: 1, createdAt: new Date().toISOString(), selection,
    conversations: conversations.map(safeConversation),
    projects: projects.map((p) => take(p, ["_id", "name", "description", "instructions"])),
    files: files.map((f) => take(f, ["_id", "fileId", "originalName", "mimeType", "size", "extension", "category", "kind", "ownerType", "ownerId", "folderId"])),
    folders: folders.map((f) => take(f, ["_id", "name", "parentId"])),
    documents: documents.map((d) => take(d, ["_id", "projectId", "conversationId", "fileId", "tables", "chunks"])),
    settings: settings ? safeSettings(settings, { includeFiles: has("files") }) : null,
  }));
  validateDependencies(manifest);
  const manifestJson = JSON.stringify(manifest);
  if (files.reduce((s, f) => s + f.size, 0) + Buffer.byteLength(manifestJson) > 512 * 1024 * 1024) throw workbenchError("备份内容总大小不能超过 512 MB");
  return {
    manifest,
    entries: [{ name: "manifest.json", buffer: Buffer.from(manifestJson) }, ...files.map((f) => ({ name: `files/${f.fileId}`, path: getStoredFileAbsolutePath(f) }))],
  };
}

export async function createBackup(userId, { selection, password, destination, scheduleId }) {
  selection = selectSections(selection);
  validatePassword(password);
  if (destination?.connectionId) await assertExternalToolsEnabled(userId);
  const job = await beginJob(userId, selection, "backup", { destination, scheduleId }), dest = jobPath(job);
  try {
    await mkdir(path.dirname(dest), { recursive: true });
    const { manifest, entries } = await snapshot(userId, selection);
    await encryptBackup(zipStream(entries), dest, password);
    if ((await stat(dest)).size > 1024 * 1024 * 1024) throw workbenchError("备份超过 1 GB 限制");
    if (destination?.connectionId) {
      if (!destination.path?.trim()) throw workbenchError("请选择远端目标路径");
      await uploadBackup(userId, {
        connectionId: destination.connectionId, localPath: dest,
        destinationPath: `${destination.path.replace(/\/$/, "")}/vectaix-${job._id}.vxb`, maxBytes: 1024 * 1024 * 1024,
      });
    }
    const counts = Object.fromEntries(selection.map((k) => [k, k === "settings" ? Number(Boolean(manifest.settings)) : manifest[k].length]));
    await finishJob(job, { status: "completed", filename: `vectaix-${job._id}.vxb`, counts });
    return job;
  } catch (e) {
    await rm(dest, { force: true });
    await finishJob(job, { status: "failed", error: e.status ? e.message : "备份失败，请检查存储空间与远端连接" });
    throw e;
  }
}

async function requireBackup(userId, id) {
  const job = await BackupJob.findOne({ _id: requireObjectId(id), userId });
  if (!job) throw workbenchError("备份不存在", 404);
  return job;
}
export async function backupDownload(userId, id) {
  const job = await requireBackup(userId, id);
  if (job.status !== "completed" || job.type !== "backup") throw workbenchError("备份文件尚未生成");
  await stat(jobPath(job));
  return { path: jobPath(job), filename: job.filename };
}
export async function deleteBackup(userId, id) {
  const job = await requireBackup(userId, id);
  if (job.status === "running") throw workbenchError("不能删除正在运行的任务", 409);
  await rm(jobPath(job), { force: true });
  await job.deleteOne();
}

async function withUploadedBackup(userId, upload, password, type, handler) {
  validatePassword(password);
  if (!upload || upload.size > 1024 * 1024 * 1024) throw workbenchError("备份文件最大 1 GB");
  const job = await beginJob(userId, [], type);
  const dir = path.join(root(), String(userId), `inspect-${crypto.randomUUID()}`);
  try {
    await mkdir(dir, { recursive: true });
    const enc = path.join(dir, "encrypted"), dec = path.join(dir, "archive.zip");
    await pipeline(Readable.fromWeb(upload.stream()), createWriteStream(enc, { flags: "wx", mode: 0o600 }));
    await decryptBackup(enc, dec, password).catch((e) => { throw workbenchError(e.message.includes("密码") ? e.message : "备份文件无法解密"); });
    const entries = await extractZipFile(dec, path.join(dir, "contents"), { maxBytes: 512 * 1024 * 1024, maxEntries: 100000 });
    const meta = entries.get("manifest.json");
    if (!meta || meta.size > 50 * 1024 * 1024) throw workbenchError("备份目录缺失或过大");
    const raw = await readFile(meta.path), manifest = JSON.parse(raw.toString("utf8"));
    return await handler({ manifest, entries, counts: validateManifest(manifest, entries), digest: crypto.createHash("sha256").update(raw).digest("hex") }, job);
  } catch (e) {
    if (type === "restore" && job.status === "running") await finishJob(job, { status: "failed", error: "备份校验失败，未恢复内容" });
    throw e;
  } finally {
    await rm(dir, { recursive: true, force: true });
    if (type === "inspect") await job.deleteOne();
  }
}

export const inspectBackup = (userId, upload, password) =>
  withUploadedBackup(userId, upload, password, "inspect", ({ manifest, counts, digest }) => ({
    createdAt: manifest.createdAt, selection: manifest.selection, counts, digest,
    includesSettings: Boolean(manifest.settings), restoreMode: "所有内容恢复为新副本；只有勾选个人设置时才覆盖对应偏好。",
  }));

export const restoreBackup = (userId, upload, password, { digest, applySettings = false }) =>
  withUploadedBackup(userId, upload, password, "restore", async ({ manifest, entries, counts, digest: actualDigest }, job) => {
    if (!digest || digest !== actualDigest) throw workbenchError("请先预览此备份，再确认恢复");
    job.selection = manifest.selection;
    const mappings = new Map(), created = [], createdFiles = [];
    try {
      for (const k of ["projects", "conversations", "folders", "documents"]) {
        for (const item of manifest[k]) mappings.set(item._id, String(new mongoose.Types.ObjectId()));
      }
      const projIds = new Set(manifest.projects.map((p) => p._id)), convIds = new Set(manifest.conversations.map((c) => c._id)), foldIds = new Set(manifest.folders.map((f) => f._id));
      const copy = (item, keys) => ({ ...rewriteReferences(take(item, keys), mappings), _id: mappings.get(item._id), userId });
      const pre = [
        [WorkspaceProject, manifest.projects.map((p) => ({ ...copy(p, ["name", "description", "instructions"]), name: `${p.name}（恢复副本）`.slice(0, 100) }))],
        [FileFolder, manifest.folders.map((f) => ({ ...copy(f, ["name", "parentId"]), name: f.parentId ? f.name : `${f.name.slice(0, 170)}（恢复 ${String(job._id).slice(-8)}）` }))],
      ];
      for (const [Model, docs] of pre) for (const d of docs) { if (!d._id) throw new Error("备份记录映射失败"); await new Model(d).validate(); }
      for (const file of manifest.files) {
        const entryPath = entries.get(`files/${file.fileId}`).path;
        if (file.category !== "document") {
          const handle = await open(entryPath, "r"), hdr = Buffer.alloc(64);
          try { await handle.read(hdr, 0, 64, 0); } finally { await handle.close(); }
          const media = inspectUploadedFile(hdr, file.extension);
          if (!media || media.mimeType !== file.mimeType || media.category !== file.category) throw workbenchError("备份中的媒体文件格式无效");
        }
        let ownerType = "library", ownerId = null;
        if (applySettings && file.kind === "avatar" && [manifest.settings?.avatarFileId, manifest.settings?.assistant?.avatarFileId].includes(file.fileId)) {
          if (file.category !== "image") throw workbenchError("备份头像不是图片");
          ownerType = "avatar"; ownerId = userId;
        }
        if (file.ownerType === "project" && projIds.has(file.ownerId)) { ownerType = "project"; ownerId = mappings.get(file.ownerId); }
        if (file.ownerType === "conversation" && convIds.has(file.ownerId)) { ownerType = "conversation"; ownerId = mappings.get(file.ownerId); }
        const stored = await createStoredFileFromWebStream({
          userId, input: Readable.toWeb(createReadStream(entryPath)), maxBytes: file.size,
          originalName: file.originalName, mimeType: file.mimeType, extension: file.extension, category: file.category,
          kind: ownerType === "library" ? "library" : ownerType === "avatar" ? "avatar" : file.kind, ownerType, ownerId,
        });
        createdFiles.push(stored);
        stored.folderId = foldIds.has(file.folderId) ? mappings.get(file.folderId) : null;
        await stored.save();
        mappings.set(file.fileId, stored.fileId);
      }
      const post = [
        [Conversation, manifest.conversations.map((c) => ({
          ...rewriteReferences(safeConversation(c), mappings), _id: mappings.get(c._id), userId,
          title: `${c.title}（恢复副本）`, projectId: projIds.has(c.projectId) ? mappings.get(c.projectId) : null, activeTaskId: null,
        }))],
        [WorkspaceDocument, manifest.documents.filter((d) => mappings.has(d.fileId)).map((d) => ({
          ...copy(d, ["fileId", "tables", "chunks"]),
          projectId: projIds.has(d.projectId) ? mappings.get(d.projectId) : null, conversationId: convIds.has(d.conversationId) ? mappings.get(d.conversationId) : null,
        }))],
      ];
      for (const [Model, docs] of post) for (const d of docs) await new Model(d).validate();
      for (const [Model, docs] of [...pre, ...post]) if (docs.length) { created.push([Model, docs.map((d) => d._id)]); await Model.insertMany(docs); }
      if (applySettings && manifest.settings) {
        const settings = safeSettings(manifest.settings);
        for (const a of [settings.avatarFileId, settings.assistant?.avatarFileId]) {
          if (a && !mappings.has(a)) throw workbenchError("备份缺少头像文件，请选择包含文件的完整备份");
        }
        const restored = rewriteReferences(settings, mappings);
        Object.assign(restored, validatePreferences({ assistant: restored.assistant, appearance: restored.appearance }));
        await UserSettings.updateOne({ userId }, { $set: restored }, { upsert: true, runValidators: true });
      }
      await finishJob(job, { status: "completed", counts });
      return { job, counts };
    } catch (e) {
      for (const [Model, ids] of created.reverse()) await Model.deleteMany({ userId, _id: { $in: ids } });
      for (const f of createdFiles) await deleteStoredFileDocument(f);
      await finishJob(job, { status: "failed", error: "恢复未完成，已移除本次新建内容" });
      throw e;
    }
  });

export async function saveSchedule(userId, body, id) {
  const selection = selectSections(body.selection), password = validatePassword(body.password);
  if (body.destination?.connectionId) await assertExternalToolsEnabled(userId);
  const validTime = ["daily", "weekly"].includes(body.frequency)
    && Number.isInteger(body.hour) && body.hour >= 0 && body.hour <= 23
    && Number.isInteger(body.minute) && body.minute >= 0 && body.minute <= 59
    && Number.isInteger(body.weekday) && body.weekday >= 0 && body.weekday <= 6;
  if (!validTime) throw workbenchError("备份时间无效");
  if (body.destination?.connectionId && !body.destination.path?.trim()) throw workbenchError("请填写远端保存路径");
  const s = id ? await BackupSchedule.findOne({ _id: requireObjectId(id), userId }) : new BackupSchedule({ userId });
  if (!s) throw workbenchError("定时备份不存在", 404);
  s.set({
    selection, frequency: body.frequency, hour: body.hour, minute: body.minute, weekday: body.weekday,
    destination: body.destination, enabled: body.enabled !== false,
    encryptedPassword: encryptSecret(password, `backup-schedule:${userId}:${s._id}`),
  });
  s.nextRunAt = nextScheduleRun(s);
  await s.save();
  return BackupSchedule.findById(s._id).lean();
}

export async function setScheduleEnabled(userId, id, enabled, now = new Date()) {
  booleanField(enabled, "定时备份状态");
  const s = await BackupSchedule.findOne({ _id: requireObjectId(id), userId });
  if (!s) throw workbenchError("定时备份不存在", 404);
  const patch = { enabled, ...(enabled && !s.enabled ? { nextRunAt: nextScheduleRun(s, now) } : {}) };
  return BackupSchedule.findOneAndUpdate({ _id: id, userId }, { $set: patch }, { new: true }).lean();
}

export async function runDueBackups(now = new Date()) {
  const due = await BackupSchedule.find({ enabled: true, nextRunAt: { $lte: now } }).select("+encryptedPassword").sort({ nextRunAt: 1 });
  for (const s of due) {
    const claimed = await BackupSchedule.updateOne(
      { _id: s._id, enabled: true, nextRunAt: s.nextRunAt },
      { $set: { nextRunAt: nextScheduleRun(s, now), lastRunAt: now, lastError: null } },
    );
    if (!claimed.modifiedCount) continue;
    try {
      await createBackup(String(s.userId), {
        selection: s.selection, destination: s.destination, scheduleId: s._id,
        password: decryptSecret(s.encryptedPassword, `backup-schedule:${s.userId}:${s._id}`),
      });
    } catch (e) {
      const msg = e.status >= 400 && e.status < 500 ? e.message : "定时备份失败，请检查密码配置、存储空间与远端连接";
      await BackupSchedule.updateOne({ _id: s._id }, { $set: { lastError: msg } });
    }
  }
}

export const recoverInterruptedBackups = () => BackupJob.updateMany({ status: "running" }, { $set: { status: "failed", error: "服务重启导致任务中断，请重新操作", completedAt: new Date() } });
export const deleteUserBackups = (userId) => Promise.all([BackupSchedule.deleteMany({ userId }), BackupJob.deleteMany({ userId }), rm(path.join(root(), String(userId)), { recursive: true, force: true })]);
