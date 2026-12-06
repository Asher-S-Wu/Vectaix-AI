import crypto from "node:crypto";
import StoredFile from "@/models/StoredFile";
import WorkspaceDocument from "@/models/WorkspaceDocument";
import { getModelConnection } from "@/lib/server/models/service";
import { encryptSecret, decryptSecret } from "@/lib/server/security/secrets.mjs";
import { readStoredFileBuffer } from "@/lib/server/storage/service";
import { withProjectLock } from "@/lib/server/workbench/projectLock";
import { uploadDeepSeekFile, deleteDeepSeekFile, recognizeDeepSeekDocument, filePurpose, deepseekError } from "./api.js";

const sha256 = (v) => crypto.createHash("sha256").update(v).digest("hex");
export async function ensureDeepSeekFile({ file, userId, signal, connection }) {
  if (!file || String(file.userId) !== String(userId) || !["image", "document"].includes(file.category)) throw deepseekError("无法读取此附件", 404);
  const active = connection || await getModelConnection(), keyId = sha256(active.provider.apiKey);
  return withProjectLock(String(userId), `deepseek:${file.fileId}`, async () => {
    const cur = await StoredFile.findOne({ userId, fileId: file.fileId });
    if (!cur) throw deepseekError("附件不存在", 404);
    const input = await readStoredFileBuffer(cur), sourceHash = sha256(input), existing = cur.deepseekFiles.find((i) => i.keyId === keyId && i.sourceHash === sourceHash);
    if (existing) return existing.id;
    const uploaded = await uploadDeepSeekFile(new File([input], cur.originalName, { type: cur.mimeType }), { connection: active, signal, purpose: filePurpose(`.${cur.extension}`) });
    const remote = { id: uploaded.id, keyId, sourceHash, encryptedApiKey: encryptSecret(active.provider.apiKey, `deepseek:file:${cur.fileId}`) };
    try { if ((await StoredFile.updateOne({ _id: cur._id, userId }, { $push: { deepseekFiles: remote } })).matchedCount !== 1) throw deepseekError("文件已被删除", 409); } catch (e) { await deleteDeepSeekFile(remote.id, { connection: active }); throw e; }
    return remote.id;
  });
}
export async function deleteDeepSeekFiles(file) {
  for (const r of file.deepseekFiles || []) { await deleteDeepSeekFile(r.id, { connection: { provider: { apiKey: decryptSecret(r.encryptedApiKey, `deepseek:file:${file.fileId}`) } } }); await StoredFile.updateOne({ _id: file._id }, { $pull: { deepseekFiles: { id: r.id } } }); }
}
export async function authorizeDeepSeekFile(id, { userId, connection, scopeQuery }) {
  if (!await StoredFile.exists({ ...scopeQuery, userId, deepseekFiles: { $elemMatch: { id, keyId: sha256(connection.provider.apiKey) } } })) throw deepseekError("当前对话无权读取此 DeepSeek 文件", 403);
}
export const indexDeepSeekDocumentText = ({ userId, fileId, signal }) => withProjectLock(String(userId), `deepseek-text:${fileId}`, async () => {
  const [doc, file] = await Promise.all([WorkspaceDocument.findOne({ userId, fileId }), StoredFile.findOne({ userId, fileId, category: "document" })]);
  if (!file || !["pdf", "doc", "docx", "ppt", "pptx"].includes(file.extension)) throw deepseekError("无法预览此文档", 400);
  const input = await readStoredFileBuffer(file), sourceHash = sha256(input);
  if (doc?.ocrSourceHash === sourceHash) return;
  const result = await recognizeDeepSeekDocument(new File([input], file.originalName, { type: file.mimeType }), { signal }), chunks = [];
  for (const p of result.pages) for (let off = 0; off < p.text.length; off += 4000) chunks.push({ locator: `第 ${p.index + 1} 页${p.finish_reason === "length" ? "（识别内容不完整）" : ""}`, text: p.text.slice(off, off + 4000) });
  await WorkspaceDocument.updateOne({ userId, fileId }, { $set: { chunks, ocrSourceHash: sourceHash } }, { upsert: true });
});
