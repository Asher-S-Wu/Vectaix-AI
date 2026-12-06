import { localizedRoute } from '@/lib/server/localizedRoute';
import { getModelConfig, isImageGenerationModel } from '@/lib/shared/models';
import { getImageModelConfig, validateImageOptions, validateImageReferences } from '@/lib/media/shared/models';
import { createAndStoreImageFiles, resolveImageServiceConfig, validateImagePrompt } from '@/lib/media/server/imageService';
import { isNonEmptyString, sanitizeStoredMessagesStrict } from '@/app/api/chat/utils';
import { createChatSseResponse, createConversationTurn, parseAndAuthChatRequest } from '@/app/api/chat/_streamCore';
import { collectStoredFileIds, findOwnedStoredFile, readStoredFileBuffer, serializeStoredFile } from '@/lib/server/storage/service';
import { MAX_REQUEST_BYTES } from '@/lib/server/chat/routeConstants';
import { assertMediaWriteLeaseActive, beginMediaWriteLease, endMediaWriteLease } from '@/lib/media/server/userOperationLeases';
import { httpError, jsonError } from '@/app/api/_helpers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const publicError = (e) => ((Number.isInteger(e?.status) && e.status >= 400 && e.status < 500) || e?.code === 'SERVICE_NOT_CONFIGURED' ? e.message : '媒体生成失败');
const toInline = (r) => ({ inlineData: { fileId: r.fileId, url: r.url, mimeType: r.mimeType, name: r.name, size: r.size } });
const normalizeOpts = (model, v) => validateImageOptions({ model, ...(v && typeof v === 'object' && !Array.isArray(v) ? { size: v.size, quality: v.quality, count: v.count } : {}) });
const extractPrompt = (msg, fb) => (isNonEmptyString(fb) ? fb.trim() : isNonEmptyString(msg?.content) ? msg.content.trim() : (Array.isArray(msg?.parts) ? msg.parts : []).map((p) => (typeof p?.text === 'string' ? p.text.trim() : '')).filter(Boolean).join('\n\n'));

async function loadReferenceImages({ userId, fileIds, model }) {
  const cfg = getImageModelConfig(model);
  if (fileIds.length > cfg.maxReferenceImages) throw httpError(`最多支持 ${cfg.maxReferenceImages} 张参考图片`);
  const files = [];
  for (const fileId of fileIds) {
    const stored = await findOwnedStoredFile({ userId, fileId });
    if (!stored) throw httpError('参考图片不存在或无权访问', 404);
    if (stored.category !== 'image') throw httpError('参考图片格式不受支持');
    files.push(stored);
  }
  validateImageReferences(model, files.map((f) => ({ name: f.originalName, type: f.mimeType, size: f.size })));
  return Promise.all(files.map(async (f) => new File([await readStoredFileBuffer(f)], f.originalName, { type: f.mimeType })));
}

export const POST = localizedRoute(async (req) => {
  let lease = null;
  let leaseTransferred = false;
  let leaseReleased = false;
  const releaseLease = async () => { if (lease && !leaseReleased) { leaseReleased = true; await endMediaWriteLease(lease).catch((e) => console.error('[Media Chat] release media write lease:', e)); } };
  try {
    const init = await parseAndAuthChatRequest(req, { ratePrefix: 'chat-media', maxBytes: MAX_REQUEST_BYTES, leanUser: true, validateBody: (b) => (!isImageGenerationModel(b.model) ? jsonError('此接口仅支持图片生成') : null) });
    if (init.error) return init.error;
    const { auth, body } = init;
    const { prompt, model, config, conversationId, mode, messages, userMessageId, modelMessageId } = body;
    lease = await beginMediaWriteLease(auth.userId);
    const turn = await createConversationTurn({ conversationId, userId: auth.userId, expectedMediaType: getModelConfig(model)?.mediaType, mode, messages, userMessageId, modelMessageId });

    let sanitized = null;
    let currentUserMessage;
    let mediaOptions;
    let imageIds;
    if (turn.isRegenerate) {
      await assertMediaWriteLeaseActive(lease);
      sanitized = sanitizeStoredMessagesStrict(messages);
      currentUserMessage = sanitized.at(-1);
      if (currentUserMessage?.role !== 'user') throw httpError('重新生成缺少用户消息');
      mediaOptions = normalizeOpts(model, currentUserMessage?.providerState?.media);
      imageIds = Array.from(new Set((currentUserMessage.parts || []).map((p) => p?.inlineData?.fileId).filter(isNonEmptyString)));
    } else {
      mediaOptions = normalizeOpts(model, config?.media);
      imageIds = Array.from(new Set((Array.isArray(config?.images) ? config.images : []).filter((i) => isNonEmptyString(i?.fileId)).map((i) => i.fileId.trim())));
    }
    const promptText = turn.isRegenerate ? extractPrompt(currentUserMessage, prompt) : prompt.trim();
    validateImagePrompt(model, promptText);
    const referenceImages = await loadReferenceImages({ userId: auth.userId, fileIds: imageIds, model });
    await resolveImageServiceConfig(model);
    if (turn.isRegenerate) {
      const nextIds = collectStoredFileIds(sanitized);
      await turn.bindFiles(nextIds);
      turn.markRemovedAfterRegenerate(nextIds);
    } else {
      if (!turn.id) { await assertMediaWriteLeaseActive(lease); await turn.ensureCreated({ title: promptText || '图片生成', model }); }
      let storedRefs = [];
      if (imageIds.length) {
        await assertMediaWriteLeaseActive(lease);
        const byId = new Map((await turn.bindFiles(imageIds)).map((f) => [f.fileId, serializeStoredFile(f)]));
        storedRefs = imageIds.map((id) => byId.get(id));
        if (storedRefs.some((item) => !item || item.category !== 'image')) throw httpError('媒体模型仅支持图片作为参考附件');
      }
      currentUserMessage = { id: turn.userMessageId, role: 'user', content: promptText, type: 'parts', parts: [...(promptText ? [{ text: promptText }] : []), ...storedRefs.map(toInline)], providerState: { media: mediaOptions } };
    }
    const updatedAt = new Date();
    await assertMediaWriteLeaseActive(lease);
    await turn.writeUpdate(turn.isRegenerate ? { $set: { messages: sanitized, updatedAt } } : { $push: { messages: currentUserMessage }, $set: { updatedAt } }, { usePermit: false, fallbackTime: updatedAt });
    const effectivePrompt = extractPrompt(currentUserMessage, prompt);
    validateImagePrompt(model, effectivePrompt);
    leaseTransferred = true;
    return createChatSseResponse(req, turn.id, {
      onCleanup: releaseLease,
      async run({ isAborted, sendEvent, sendDone, closeQuietly, failStream, controller }) {
        const generatedFileIds = [];
        try {
          sendEvent({ type: 'image_gen_start' });
          await assertMediaWriteLeaseActive(lease);
          const batch = await createAndStoreImageFiles({ ...mediaOptions, userId: auth.userId, prompt: effectivePrompt, images: referenceImages, ownerType: 'conversation', ownerId: turn.id, signal: req.signal, mediaWriteLease: lease, onFileSaved: (s) => { generatedFileIds.push(s.fileId); } });
          if (!batch.results.some((i) => i.success)) throw httpError(batch.results.map((i, idx) => `第 ${idx + 1} 张：${i.message}`).join('；'), batch.results[0].status);
          const modelMessage = { id: turn.modelMessageId, role: 'model', model, content: '', type: 'parts', parts: batch.results.map((i, idx) => (i.success ? toInline(i) : { text: `第 ${idx + 1} 张生成失败：${i.message}` })), providerState: { media: { type: 'image', model, options: mediaOptions } } };
          if (isAborted()) { await turn.rollback({ extraFileIds: generatedFileIds }); closeQuietly(); return; }
          await assertMediaWriteLeaseActive(lease);
          await turn.persistAndCleanup(modelMessage, { updatedAt: new Date() });
          await turn.cleanupRemovedFiles();
          sendEvent({ type: 'image_gen_complete', parts: modelMessage.parts, providerState: modelMessage.providerState });
          sendDone();
          controller.close();
        } catch (error) {
          await turn.rollback({ extraFileIds: generatedFileIds }).catch(() => {});
          if (isAborted() || error?.name === 'AbortError') { closeQuietly(); return; }
          failStream({ type: 'stream_error', message: publicError(error) }, error);
        }
      },
    });
  } catch (error) {
    console.error('[Media Chat] request failed:', { name: error?.name || 'Error', status: error?.status, requestId: error?.requestId });
    return jsonError(publicError(error), Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599 ? error.status : 500);
  } finally { if (!leaseTransferred) await releaseLease(); }
});
