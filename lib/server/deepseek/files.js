import crypto from 'node:crypto';
import StoredFile from '@/models/StoredFile';
import { getModelConnection } from '@/lib/server/models/service';
import { encryptSecret, decryptSecret } from '@/lib/server/security/secrets.mjs';
import { readStoredFileBuffer } from '@/lib/server/storage/service';
import { withProjectLock } from '@/lib/server/workbench/projectLock';
import { billDeepSeekOperation } from './billing';
import { uploadDeepSeekFile, deleteDeepSeekFile, recognizeDeepSeekDocument, filePurpose, deepseekError } from './api';
import WorkspaceDocument from '@/models/WorkspaceDocument';

export async function ensureDeepSeekFile({ file, userId, signal, connection }) {
  if (!file || String(file.userId) !== String(userId) || !['image', 'document'].includes(file.category)) throw deepseekError('无法读取此附件', 404);
  const active = connection || await getModelConnection();
  const keyId = crypto.createHash('sha256').update(active.provider.apiKey).digest('hex');
  return withProjectLock(String(userId), `deepseek:${file.fileId}`, async () => {
    const current = await StoredFile.findOne({ userId, fileId: file.fileId });
    if (!current) throw deepseekError('附件不存在', 404);
    const input = await readStoredFileBuffer(current);
    const sourceHash = crypto.createHash('sha256').update(input).digest('hex');
    const existing = current.deepseekFiles.find(item => item.keyId === keyId && item.sourceHash === sourceHash);
    if (existing) return existing.id;
    const uploaded = await billDeepSeekOperation({
      userId: String(userId), feature: 'deepseek_file', clientOperationId: crypto.randomUUID(),
      fingerprintInput: { fileId: current.fileId, purpose: filePurpose(`.${current.extension}`) },
      execute: onDispatched => uploadDeepSeekFile(new File([input], current.originalName, { type: current.mimeType }), { connection: active, signal, onDispatched, purpose: filePurpose(`.${current.extension}`) }),
      price: result => result.purpose === 'user_data' ? 0 : null,
    });
    const remote = { id: uploaded.result.id, keyId, sourceHash, encryptedApiKey: encryptSecret(active.provider.apiKey, `deepseek:file:${current.fileId}`) };
    try {
      const saved = await StoredFile.updateOne({ _id: current._id, userId }, { $push: { deepseekFiles: remote } });
      if (saved.matchedCount !== 1) throw deepseekError('文件已被删除', 409);
    } catch (error) { await deleteDeepSeekFile(remote.id, { connection: active }); throw error; }
    return remote.id;
  });
}

export async function deleteDeepSeekFiles(file) {
  for (const remote of file.deepseekFiles || []) {
    const apiKey = decryptSecret(remote.encryptedApiKey, `deepseek:file:${file.fileId}`);
    await deleteDeepSeekFile(remote.id, { connection: { provider: { apiKey } } });
    await StoredFile.updateOne({ _id: file._id }, { $pull: { deepseekFiles: { id: remote.id } } });
  }
}

export async function authorizeDeepSeekFile(id, { userId, connection, scopeQuery }) {
  const keyId = crypto.createHash('sha256').update(connection.provider.apiKey).digest('hex');
  if (!await StoredFile.exists({ ...scopeQuery, userId, deepseekFiles: { $elemMatch: { id, keyId } } })) throw deepseekError('当前对话无权读取此 DeepSeek 文件', 403);
}

export async function indexDeepSeekDocumentText({ userId, fileId, signal }) {
  return withProjectLock(String(userId), `deepseek-text:${fileId}`, async () => {
    const document = await WorkspaceDocument.findOne({ userId, fileId });
    const file = await StoredFile.findOne({ userId, fileId, category: 'document' });
    if (!file || !['pdf', 'doc', 'docx', 'ppt', 'pptx'].includes(file.extension)) throw deepseekError('无法预览此文档', 400);
    const input = await readStoredFileBuffer(file);
    const sourceHash = crypto.createHash('sha256').update(input).digest('hex');
    if (document?.ocrSourceHash === sourceHash) return;
    const { result } = await billDeepSeekOperation({
      userId: String(userId), feature: 'deepseek_ocr', clientOperationId: crypto.randomUUID(), fingerprintInput: { fileId },
      execute: onDispatched => recognizeDeepSeekDocument(new File([input], file.originalName, { type: file.mimeType }), { signal, onDispatched }),
      price: (result, rate) => result.page_count * rate.ocrCnyPerThousandPages / 1000,
    });
    const chunks = [];
    for (const page of result.pages) for (let offset = 0; offset < page.text.length; offset += 4000) chunks.push({ locator: `第 ${page.index + 1} 页${page.finish_reason === 'length' ? '（识别内容不完整）' : ''}`, text: page.text.slice(offset, offset + 4000) });
    await WorkspaceDocument.updateOne({ userId, fileId }, { $set: { chunks, ocrSourceHash: sourceHash } }, { upsert: true });
  });
}
