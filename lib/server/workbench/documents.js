import path from "node:path";
import { readFile } from "node:fs/promises";
import { Worker } from "node:worker_threads";
import ExcelJS from "exceljs";
import { Document, Packer, Paragraph, HeadingLevel } from "docx";
import Conversation from "@/models/Conversation";
import WorkspaceProject from "@/models/WorkspaceProject";
import WorkbenchTask from "@/models/WorkbenchTask";
import WorkspaceDocument from "@/models/WorkspaceDocument";
import StoredFile from "@/models/StoredFile";
import { createStoredFile, deleteStoredFileDocument, getStoredFileAbsolutePath, serializeStoredFile } from "@/lib/server/storage/service";
import { inspectUploadedFile } from "@/lib/server/storage/fileInspection";
import { assertStoredFilesUnreferenced } from "@/lib/server/storage/references";
import { isSupportedUploadExtension } from "@/lib/shared/attachments";
import { probeVideoDuration } from "@/lib/media/server/videoMetadata";
import { probeAudioSource } from "@/lib/media/server/audioTranscoding";
import { beginMediaWriteLease, assertMediaWriteLeaseActive, endMediaWriteLease } from "@/lib/media/server/userOperationLeases";
import { requireObjectId, workbenchError } from "./apiHelpers.js";
import { withProjectLock } from "./projectLock.js";
import { ACTIVE_TASK_STATUSES } from "./config.js";

export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
const MAX_TEXT = 2_000_000, PARSED_EXT = new Set(["xlsx", "csv", "txt", "md"]);
const TYPES = {
  pdf: "application/pdf", doc: "application/msword", ppt: "application/vnd.ms-powerpoint", xls: "application/vnd.ms-excel",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv; charset=utf-8", txt: "text/plain; charset=utf-8", md: "text/markdown; charset=utf-8",
};

export const fileToMessagePart = (f) => (f.category === "image"
  ? { inlineData: { fileId: f.fileId, mimeType: f.mimeType, url: `/api/files/${f.fileId}` } }
  : { fileData: { fileId: f.fileId, mimeType: f.mimeType, url: `/api/files/${f.fileId}`, name: f.originalName, extension: f.extension, category: f.category, size: f.size } });

const withLease = async (userId, fn) => { const lease = await beginMediaWriteLease(userId); try { return await fn(lease); } finally { await endMediaWriteLease(lease); } };
const requireProject = async (userId, projectId) => { if (!await WorkspaceProject.exists({ _id: requireObjectId(projectId), userId })) throw workbenchError("项目不存在", 404); };

const extractDocument = (buffer, extension) => new Promise((resolve, reject) => {
  const worker = new Worker(path.join(process.cwd(), "lib/server/workbench/documentParser.cjs"), {
    workerData: { buffer, extension }, resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32 },
  });
  const timer = setTimeout(() => { void worker.terminate(); reject(workbenchError("文档解析超过 30 秒，请拆分文档后上传")); }, 30_000);
  worker.once("message", (m) => { clearTimeout(timer); void worker.terminate(); m.error ? reject(workbenchError(m.error, m.status)) : resolve({ chunks: m.chunks, tables: m.tables }); });
  worker.once("error", () => { clearTimeout(timer); reject(workbenchError("文档解析失败或内容超过限制，请检查并拆分文档")); });
  worker.once("exit", () => { clearTimeout(timer); reject(workbenchError("文档解析已中止")); });
});

async function requireScope({ userId, projectId = null, conversationId = null }) {
  if (conversationId) {
    const c = await Conversation.findOne({ _id: requireObjectId(conversationId), userId }).select("projectId").lean();
    if (!c || String(c.projectId || "") !== String(projectId || "")) throw workbenchError("对话资料范围无效", 404);
  } else if (!projectId) throw workbenchError("请选择当前对话", 400);
  if (projectId) await requireProject(userId, projectId);
}

async function saveStoredDoc({ fileOpts, docOpts }) {
  await assertMediaWriteLeaseActive(fileOpts.mediaWriteLease);
  const stored = await createStoredFile(fileOpts);
  try { await WorkspaceDocument.create({ ...docOpts, userId: fileOpts.userId, fileId: stored.fileId }); }
  catch (e) { await deleteStoredFileDocument(stored); throw e; }
  return serializeStoredFile(stored);
}

export async function createScopedFileQuery({ userId, projectId = null, conversationId = null }) {
  await requireScope({ userId, projectId, conversationId });
  const scopes = [{ ownerType: "library" }], taskScopes = [];
  if (conversationId) { scopes.push({ ownerType: "conversation", ownerId: conversationId }); taskScopes.push({ conversationId }); }
  if (projectId) { scopes.push({ ownerType: "project", ownerId: projectId }); taskScopes.push({ projectId }); }
  for (const t of await WorkbenchTask.find({ userId, $or: taskScopes }).select("_id artifacts.fileId").lean()) {
    scopes.push({ ownerType: "task", ownerId: String(t._id), fileId: { $in: t.artifacts.map((f) => f.fileId) } });
  }
  return { userId, $or: scopes };
}

export async function listProjectFiles(scope) {
  const files = await StoredFile.find(await createScopedFileQuery(scope)).sort({ createdAt: -1 }).lean();
  return files.map((f) => ({ ...serializeStoredFile(f), ownerType: f.ownerType, ownerId: f.ownerId }));
}

async function uploadLockedDocument({ userId, projectId = null, conversationId = null, temporary = false, file, mediaWriteLease }) {
  if (!temporary) await requireScope({ userId, projectId, conversationId });
  const ownerType = temporary ? "temporary" : conversationId ? "conversation" : "project";
  const ownerId = temporary ? null : conversationId || projectId;
  if (!(file instanceof File) || file.size <= 0 || file.size > MAX_DOCUMENT_BYTES) throw workbenchError("请选择不超过 20MB 的资料文件");
  const originalName = file.name.trim(), extension = originalName.split(".").pop().toLowerCase();
  if (!originalName || originalName.length > 200) throw workbenchError("文件名不能为空且最多 200 个字");
  if (!Object.hasOwn(TYPES, extension) && !isSupportedUploadExtension(extension)) throw workbenchError("支持 PDF、Word、Excel、CSV、文字、图片、音频和视频资料");
  const input = Buffer.from(await file.arrayBuffer());
  if (!Object.hasOwn(TYPES, extension)) {
    const inspected = inspectUploadedFile(input, extension);
    if (!inspected) throw workbenchError("文件内容与扩展名不匹配");
    await assertMediaWriteLeaseActive(mediaWriteLease);
    const stored = await createStoredFile({ userId, input, originalName, extension, ...inspected, kind: conversationId || temporary ? "chat" : "project-media", ownerType, ownerId, mediaWriteLease });
    try {
      if (inspected.category === "audio") {
        const m = await probeAudioSource({ inputPath: getStoredFileAbsolutePath(stored), extension });
        Object.assign(stored, { audioDuration: m.duration, audioChannels: m.channels, audioSampleRate: m.sampleRate });
      } else if (inspected.category === "video") stored.videoDuration = await probeVideoDuration(getStoredFileAbsolutePath(stored));
      await assertMediaWriteLeaseActive(mediaWriteLease);
      await stored.save();
      return serializeStoredFile(stored);
    } catch (e) { await deleteStoredFileDocument(stored); throw e; }
  }
  if (extension === "pdf" && input.subarray(0, 5).toString() !== "%PDF-") throw workbenchError("PDF 文件格式不正确");
  const parsed = PARSED_EXT.has(extension) ? await extractDocument(input, extension) : { chunks: [], tables: [] };
  return saveStoredDoc({
    fileOpts: { userId, input, originalName, extension, mimeType: TYPES[extension], category: "document", kind: conversationId || temporary ? "chat" : "project-document", ownerType, ownerId, mediaWriteLease },
    docOpts: { projectId, conversationId, ...parsed },
  });
}

export const uploadProjectDocument = ({ userId, projectId, file }) =>
  withProjectLock(userId, projectId, () => withLease(userId, (mediaWriteLease) => uploadLockedDocument({ userId, projectId, file, mediaWriteLease })));
export const uploadConversationDocument = ({ userId, conversationId, projectId, file }) =>
  withProjectLock(userId, "task-creation", () => withLease(userId, (mediaWriteLease) => uploadLockedDocument({ userId, conversationId, projectId, file, mediaWriteLease })));
export const uploadTemporaryDocument = ({ userId, file, mediaWriteLease }) => uploadLockedDocument({ userId, file, temporary: true, mediaWriteLease });

export async function requireReadableProjectDocument({ userId, projectId = null, conversationId = null, fileId }) {
  if (typeof fileId !== "string") throw workbenchError("文件编号无效");
  const file = await StoredFile.findOne({ ...(await createScopedFileQuery({ userId, projectId, conversationId })), fileId, category: "document" });
  if (!file) throw workbenchError("当前对话无法读取该文档", 404);
  return file;
}

export async function readProjectDocument({ userId, projectId = null, conversationId = null, fileId, offset = 0, limit = 12 }) {
  if (typeof fileId !== "string" || !Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 30) throw workbenchError("文档读取参数不正确");
  const file = await requireReadableProjectDocument({ userId, projectId, conversationId, fileId });
  if (["pdf", "doc", "docx", "ppt", "pptx"].includes(file.extension)) await (await import("@/lib/server/deepseek/files")).indexDeepSeekDocumentText({ userId, fileId });
  const doc = await WorkspaceDocument.findOne({ userId, fileId }, { chunks: { $slice: [offset, limit] } }).lean();
  if (!doc) throw workbenchError("文件不存在", 404);
  const [{ total }] = await WorkspaceDocument.aggregate([{ $match: { _id: doc._id } }, { $project: { total: { $size: "$chunks" } } }]);
  return { chunks: doc.chunks, total, nextOffset: offset + doc.chunks.length < total ? offset + doc.chunks.length : null };
}

export const deleteConversationDocument = ({ userId, conversationId, projectId, fileId }) =>
  withProjectLock(userId, "task-creation", async () => {
    await requireScope({ userId, conversationId, projectId });
    if (await WorkbenchTask.exists({ userId, conversationId, status: { $in: ACTIVE_TASK_STATUSES } })) throw workbenchError("请等待当前任务结束后再删除资料", 409);
    const file = await StoredFile.findOne({ userId, ownerType: "conversation", ownerId: conversationId, fileId });
    if (!file) throw workbenchError("当前对话资料不存在", 404);
    const conv = await Conversation.findOne({ _id: conversationId, userId }).select("title messages").lean();
    const messages = conv.messages.map((m) => ({ ...m, parts: m.parts?.filter((p) => p.fileData?.fileId !== fileId && p.inlineData?.fileId !== fileId) }));
    await assertStoredFilesUnreferenced(userId, [file], { excludeConversationIds: [conversationId], remainingConversation: { title: conv.title, messages } });
    await Conversation.updateOne({ _id: conversationId, userId }, { $pull: { "messages.$[].parts": { $or: [{ "fileData.fileId": fileId }, { "inlineData.fileId": fileId }] } } });
    await deleteStoredFileDocument(file);
  });

export const deleteProjectDocument = ({ userId, projectId, fileId }) =>
  withProjectLock(userId, projectId, async () => {
    await requireProject(userId, projectId);
    if (await WorkbenchTask.exists({ userId, projectId, status: { $in: ACTIVE_TASK_STATUSES } })) throw workbenchError("请等待项目任务结束后再删除资料", 409);
    const file = await StoredFile.findOne({ userId, ownerType: "project", ownerId: projectId, kind: { $in: ["project-document", "project-media"] }, fileId });
    if (!file) throw workbenchError("项目文件不存在", 404);
    await assertStoredFilesUnreferenced(userId, [file]);
    await WorkspaceDocument.deleteOne({ userId, projectId, fileId });
    await deleteStoredFileDocument(file);
  });

export const createTaskArtifact = ({ userId, projectId = null, conversationId, taskId, name, format, content, columns, rows }) =>
  withLease(userId, async (mediaWriteLease) => {
    await requireScope({ userId, projectId, conversationId });
    if (!await WorkbenchTask.exists({ _id: requireObjectId(taskId), userId, projectId, conversationId: requireObjectId(conversationId) })) throw workbenchError("任务不存在", 404);
    if (!["docx", "md", "xlsx", "csv"].includes(format)) throw workbenchError("导出支持 Word、Markdown、Excel 和 CSV");
    if (typeof name !== "string" || !name.trim() || name.length > 180 || /[\x00-\x1f/\\]/.test(name)) throw workbenchError("文件名称不正确");
    let input;
    const chunks = [], tables = [];
    const addChunk = (loc, val) => {
      const t = String(val).trim();
      for (let o = 0; o < t.length; o += 4000) {
        chunks.push({ locator: t.length > 4000 ? `${loc}（第 ${Math.floor(o / 4000) + 1} 段）` : loc, text: t.slice(o, o + 4000) });
        if (chunks.length > 12000) throw workbenchError("导出内容段落过多，请拆分成果");
      }
    };
    if (format === "md" || format === "docx") {
      if (typeof content !== "string" || !content.trim() || content.length > MAX_TEXT) throw workbenchError("报告内容不能为空且最多 200 万字");
      const lines = content.split(/\r?\n/);
      input = format === "md" ? Buffer.from(content, "utf8") : await Packer.toBuffer(new Document({
        sections: [{
          properties: {},
          children: lines.map((line) => {
            const h = /^(#{1,3})\s+(.+)$/.exec(line);
            return new Paragraph(h ? { text: h[2], heading: [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3][h[1].length - 1] } : { text: line });
          }),
        }],
      }));
      lines.forEach((line, i) => addChunk(`第 ${i + 1} ${format === "docx" ? "段" : "行"}`, format === "docx" ? line.replace(/^#{1,3}\s+/, "") : line));
    } else {
      if (!Array.isArray(columns) || !columns.length || columns.length > 100 || columns.some((c) => typeof c !== "string" || !c.trim() || c.length > 200)) throw workbenchError("表格必须提供 1 至 100 个列名");
      if (!Array.isArray(rows) || rows.length > 10000) throw workbenchError("表格最多支持 1 万行");
      let size = 0;
      for (const r of rows) {
        if (!Array.isArray(r) || r.length !== columns.length) throw workbenchError("每行数据的数量必须与列名一致");
        for (const c of r) {
          if ((c !== null && !["string", "number", "boolean"].includes(typeof c)) || (typeof c === "number" && !Number.isFinite(c))) throw workbenchError("单元格只支持文字、数字、布尔值或空值");
          if ((size += String(c ?? "").length) > MAX_TEXT || (typeof c === "string" && c.length > 32767)) throw workbenchError("表格内容过长");
        }
      }
      if ((rows.length + 1) * columns.length > 200000) throw workbenchError("导出表格最多支持 20 万个单元格");
      if (format === "csv") {
        const esc = (v) => { const t = String(v ?? ""); if (/^[\s]*[=+@-]/.test(t) && typeof v === "string") throw workbenchError("CSV 不支持以公式符号开头的文字，请改用 Excel 格式"); return `"${t.replaceAll('"', '""')}"`; };
        input = Buffer.from("\uFEFF" + [columns, ...rows].map((r) => r.map(esc).join(",")).join("\r\n"), "utf8");
      } else {
        const wb = new ExcelJS.Workbook(), s = wb.addWorksheet("数据");
        s.addRow(columns); s.addRows(rows); s.getRow(1).font = { bold: true }; s.views = [{ state: "frozen", ySplit: 1 }]; s.columns.forEach((c) => { c.width = 22; });
        input = Buffer.from(await wb.xlsx.writeBuffer());
      }
      const tName = format === "csv" ? "CSV" : "数据", values = [columns, ...rows].map((r) => r.map((v) => (format === "csv" ? String(v ?? "") : v)));
      tables.push({ name: tName, rows: values.map((r, i) => ({ rowNumber: i + 1, values: r })) });
      values.forEach((r, i) => addChunk(`工作表「${tName}」第 ${i + 1} 行`, r.join("\t")));
    }
    if (input.length > MAX_DOCUMENT_BYTES) throw workbenchError("导出文件超过 20MB");
    return saveStoredDoc({
      fileOpts: { userId, input, originalName: name.endsWith(`.${format}`) ? name : `${name}.${format}`, extension: format, mimeType: TYPES[format], category: "document", kind: "task-artifact", ownerType: "task", ownerId: taskId, mediaWriteLease },
      docOpts: { projectId, conversationId, chunks, tables },
    });
  });

export async function indexStoredDocument({ userId, file, projectId = null, conversationId = null, input }) {
  if (String(file.userId) !== String(userId)) throw workbenchError("文件不存在", 404);
  if (!Object.hasOwn(TYPES, file.extension)) throw workbenchError("此文件格式不支持文档索引");
  const indexed = PARSED_EXT.has(file.extension) ? await extractDocument(input || await readFile(getStoredFileAbsolutePath(file)), file.extension) : { chunks: [], tables: [] };
  await WorkspaceDocument.updateOne({ userId, fileId: file.fileId }, { $set: { projectId, conversationId, ...indexed } }, { upsert: true, runValidators: true });
  return indexed;
}
