import { getStoredPartsFromMessage, isNonEmptyString } from '@/app/api/chat/utils';
import { buildPrivateImageDataUrl, loadOwnedMedia } from '@/lib/server/storage/providerMedia';
import { findOwnedStoredFile } from '@/lib/server/storage/service';
import { ensureDeepSeekFile } from '@/lib/server/deepseek/files';

async function fileIdToPart(fileId, { userId, signal, connection, isImage = false, categories = ['audio', 'video'] }) {
  if (isImage) return { type: 'image_url', image_url: { url: (await buildPrivateImageDataUrl({ userId, fileId })).dataUrl } };
  const file = categories.includes('document') ? await loadOwnedMedia({ userId, fileId, categories }) : await findOwnedStoredFile({ userId, fileId });
  if (file?.category === 'document') return { type: 'input_file', file_id: await ensureDeepSeekFile({ file, userId, signal, connection }) };
  const media = categories.includes('document') ? file : await loadOwnedMedia({ userId, fileId, categories });
  return { type: 'private_media', media: { category: media.category, file: media } };
}

export const normalizeOpenAIMessageContentParts = (parts) => (Array.isArray(parts) && parts.length > 0 ? parts : '');

export async function buildChatMessagesFromHistory(messages, options = {}) {
  const result = [];
  for (const msg of messages) {
    if (msg?.role !== 'user' && msg?.role !== 'model') continue;
    const role = msg.role === 'model' ? 'assistant' : 'user';
    const state = msg?.providerState ? { providerState: msg.providerState } : {};
    if (role === 'assistant' && isNonEmptyString(msg?.content)) { result.push({ role, content: msg.content, ...state }); continue; }
    const parts = [];
    for (const part of getStoredPartsFromMessage(msg) || []) {
      if (isNonEmptyString(part?.text)) parts.push({ type: 'text', text: part.text });
      else if (role === 'user' && part?.inlineData?.fileId) parts.push(await fileIdToPart(part.inlineData.fileId, { ...options, isImage: true }));
      else if (role === 'user' && part?.fileData?.fileId) parts.push(await fileIdToPart(part.fileData.fileId, options));
    }
    if (parts.length) result.push({ role, content: normalizeOpenAIMessageContentParts(parts), ...state });
  }
  return result;
}

export async function buildCurrentUserMessage({ prompt, images, attachments, userId, connection, signal }) {
  const opts = { userId, connection, signal };
  const content = isNonEmptyString(prompt) ? [{ type: 'text', text: prompt }] : [];
  for (const img of Array.isArray(images) ? images : []) if (img?.fileId) content.push(await fileIdToPart(img.fileId, { ...opts, isImage: true }));
  for (const att of Array.isArray(attachments) ? attachments : []) if (att?.fileId) content.push(await fileIdToPart(att.fileId, { ...opts, categories: ['audio', 'video', 'document'] }));
  return content;
}
