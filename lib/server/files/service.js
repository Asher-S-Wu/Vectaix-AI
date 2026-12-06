import path from "node:path";
import crypto from "node:crypto";
import { writeFile, rename, rm } from "node:fs/promises";
import StoredFile from "@/models/StoredFile";
import FileFolder from "@/models/FileFolder";
import WorkspaceProject from "@/models/WorkspaceProject";
import WorkbenchTask from "@/models/WorkbenchTask";
import { referencedFileIds } from "@/lib/server/storage/references";
import { inspectUploadedFile } from "@/lib/server/storage/fileInspection";
import { indexStoredDocument } from "@/lib/server/workbench/documents";
import { createStoredFile, findOwnedStoredFile, getStoredFileAbsolutePath, serializeStoredFile, readStoredFileBuffer, deleteStoredFileDocument } from "@/lib/server/storage/service";
import { requireObjectId, textField, workbenchError } from "@/lib/server/workbench/apiHelpers";
import { withProjectLock } from "@/lib/server/workbench/projectLock";
import { ACTIVE_TASK_STATUSES } from "@/lib/server/workbench/config";
import { zipStream } from "@/lib/server/skills/archive.mjs";

export { referencedFileIds };
const INDEXED_EXT = new Set(["pdf", "docx", "xlsx", "csv", "txt", "md"]), MEDIA_EXT_RE = /^(jpg|jpeg|png|gif|webp|bmp|tif|tiff|mp3|wav|m4a|aac|ogg|weba|mp4|mov|webm|m4v)$/;
const MANAGED = { avatar: "头像文件，请在个人资料或助手设置中更换或移除头像", "image-result": "图片生成文件，请在图片生成页面删除对应记录", "audio-generation": "语音生成文件，请在语音生成页面删除对应记录" };
export const textFile = (f) => f.category === "document" && (/^(text\/|application\/(json|xml|javascript))/.test(f.mimeType) || /^(md|txt|csv|json|yaml|yml|xml|css|js|ts|html|py|sh)$/i.test(f.extension));
export async function requireFolder(userId, id) { if (!id) return null; const f = await FileFolder.findOne({ _id: requireObjectId(id), userId }); if (!f) throw workbenchError("文件夹不存在", 404); return f; }
export async function requireFile(userId, id) { const f = await findOwnedStoredFile({ userId, fileId: id }); if (!f) throw workbenchError("文件不存在", 404); return f; }
export const fileMetadata = (f) => ({ ...serializeStoredFile(f), folderId: f.folderId, ownerType: f.ownerType, ownerId: f.ownerId, editable: textFile(f), updatedAt: f.updatedAt });
const deletionContext = async (userId) => { const [refs, tasks] = await Promise.all([referencedFileIds(userId), WorkbenchTask.find({ userId, status: { $in: ACTIVE_TASK_STATUSES } }).select("_id projectId conversationId").lean()]); return { refs, tasks }; };
const blockedReason = (userId, f, { refs, tasks }) => MANAGED[f.ownerType]
  || (String(f.userId) !== String(userId) || refs.has(f.fileId) ? "文件仍被对话、任务或头像使用，请先移除对应引用"
    : tasks.some((t) => f.ownerType === "library" || (f.ownerType === "project" && String(t.projectId) === f.ownerId) || (f.ownerType === "conversation" && String(t.conversationId) === f.ownerId) || (f.ownerType === "task" && String(t._id) === f.ownerId)) ? "相关任务正在运行，请结束后再删除" : null);
async function assertDeletable(userId, files) {
  const ctx = await deletionContext(userId), blocked = files.map((file) => ({ file, reason: blockedReason(userId, file, ctx) })).filter((i) => i.reason);
  if (blocked.length) throw workbenchError(`“${blocked[0].file.originalName}”：${blocked[0].reason}${blocked.length > 1 ? `（共 ${blocked.length} 个文件不可删除）` : ""}`, 409);
}

export async function listLibrary(userId, folderId) {
  await requireFolder(userId, folderId);
  const [folders, files, ctx] = await Promise.all([FileFolder.find({ userId }).sort({ name: 1 }).lean(), StoredFile.find({ userId, folderId: folderId || null }).sort({ originalName: 1 }), deletionContext(userId)]);
  return { folders, files: files.map((f) => ({ ...fileMetadata(f), deletionBlockedReason: blockedReason(userId, f, ctx) })) };
}
export async function uploadLibrary(userId, uploads, folderId) {
  await requireFolder(userId, folderId);
  if (!uploads.length || uploads.length > 50 || uploads.reduce((n, f) => n + f.size, 0) > 100 * 1024 * 1024) throw workbenchError("一次最多上传 50 个文件，总大小不超过 100 MB");
  const out = [];
  for (const u of uploads) {
    const ext = path.extname(u.name).slice(1).toLowerCase() || "bin", input = Buffer.from(await u.arrayBuffer()), media = inspectUploadedFile(input, ext);
    if (MEDIA_EXT_RE.test(ext) && !media) throw workbenchError("文件内容与扩展名不匹配");
    const file = await createStoredFile({ userId, input, originalName: u.name, mimeType: media ? media.mimeType : u.type || "application/octet-stream", extension: ext, category: media ? media.category : "document", kind: "library", ownerType: "library" });
    try { file.folderId = folderId || null; await file.save(); if (INDEXED_EXT.has(file.extension)) await indexStoredDocument({ userId, file }); } catch (e) { await deleteStoredFileDocument(file); throw e; }
    out.push(fileMetadata(file));
  }
  return out;
}
export async function updateFile(userId, id, body) {
  const file = await requireFile(userId, id);
  if (body.name !== undefined) { const name = textField(body.name, "文件名称", 200, true); if (/[\\/\x00-\x1f]/.test(name)) throw workbenchError("文件名称不能包含路径"); file.originalName = name; }
  if (body.folderId !== undefined) { await requireFolder(userId, body.folderId); file.folderId = body.folderId || null; }
  if (body.content !== undefined) {
    if (!textFile(file) || typeof body.content !== "string" || Buffer.byteLength(body.content) > 200000) throw workbenchError("只能编辑 200 KB 以内的文本文件");
    if (!body.content.length) throw workbenchError("文件内容不能为空");
    const target = getStoredFileAbsolutePath(file), tmp = `${target}.${crypto.randomUUID()}.tmp`, orig = await readStoredFileBuffer(file);
    try {
      await writeFile(tmp, body.content, { mode: 0o600, flag: "wx" }); await rename(tmp, target);
      if (INDEXED_EXT.has(file.extension)) await indexStoredDocument({ userId, file, projectId: file.ownerType === "project" ? file.ownerId : null, conversationId: file.ownerType === "conversation" ? file.ownerId : null });
    } catch (e) { await writeFile(target, orig, { mode: 0o600 }); throw e; } finally { await rm(tmp, { force: true }); }
    file.size = Buffer.byteLength(body.content);
  }
  await file.save(); return fileMetadata(file);
}
export async function readText(userId, id) { const f = await requireFile(userId, id); if (!textFile(f) || f.size > 200000) throw workbenchError("只能读取 200 KB 以内的文本文件"); return (await readStoredFileBuffer(f)).toString("utf8"); }
export const updateFolder = (userId, id, body) => withProjectLock(userId, "folders", async () => {
  const folder = await requireFolder(userId, id);
  if (body.name !== undefined) folder.name = textField(body.name, "文件夹名称", 200, true);
  if (body.parentId !== undefined) {
    let p = await requireFolder(userId, body.parentId);
    const parentId = p?._id || null, fid = String(folder._id), visited = new Set();
    while (p) {
      const aid = String(p._id);
      if (aid === fid) throw workbenchError("不能移动到自己或子文件夹中");
      if (visited.has(aid)) throw workbenchError("文件夹层级无效");
      visited.add(aid); p = await requireFolder(userId, p.parentId ? String(p.parentId) : null);
    }
    folder.parentId = parentId;
  }
  return folder.save();
});
export const deleteFolder = (userId, id) => withProjectLock(userId, "folders", async () => {
  const root = await requireFolder(userId, id), all = await FileFolder.find({ userId }).lean(), ids = [String(root._id)], visited = new Set(ids), children = new Map();
  for (const f of all) if (f.parentId) (children.get(String(f.parentId)) ?? children.set(String(f.parentId), []).get(String(f.parentId))).push(String(f._id));
  for (let i = 0; i < ids.length; i++) for (const cid of children.get(ids[i]) || []) if (!visited.has(cid)) { visited.add(cid); ids.push(cid); }
  const files = await StoredFile.find({ userId, folderId: { $in: ids } });
  await assertDeletable(userId, files);
  for (const f of files) await deleteStoredFileDocument(f);
  await FileFolder.deleteMany({ userId, _id: { $in: ids } });
});
export async function downloadFiles(userId, ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 100) throw workbenchError("请选择 1 到 100 个文件");
  const files = await Promise.all([...new Set(ids)].map((id) => requireFile(userId, id)));
  return zipStream(files.map((f, i) => ({ name: `${i + 1}-${f.originalName.replace(/[\\/\x00-\x1f:]/g, "_")}`, path: getStoredFileAbsolutePath(f) })));
}
export async function copyToProject(userId, fileId, projectId) {
  if (!await WorkspaceProject.exists({ _id: requireObjectId(projectId), userId })) throw workbenchError("项目不存在", 404);
  const f = await requireFile(userId, fileId), copied = await createStoredFile({ userId, input: await readStoredFileBuffer(f), originalName: f.originalName, mimeType: f.mimeType, extension: f.extension, category: f.category, kind: INDEXED_EXT.has(f.extension) ? "project-document" : "project-media", ownerType: "project", ownerId: projectId });
  try { if (INDEXED_EXT.has(f.extension)) await indexStoredDocument({ userId, file: copied, projectId }); } catch (e) { await deleteStoredFileDocument(copied); throw e; }
  return copied;
}
export async function deleteLibraryFiles(userId, ids) {
  if (!Array.isArray(ids) || !ids.length || ids.some((id) => typeof id !== "string")) throw workbenchError("请选择要删除的文件");
  const files = await Promise.all([...new Set(ids)].map((id) => requireFile(userId, id)));
  await assertDeletable(userId, files);
  for (const f of files) await deleteStoredFileDocument(f);
}
export const deleteLibraryFile = (userId, id) => deleteLibraryFiles(userId, [id]);
