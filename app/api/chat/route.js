import { localizedRoute } from '@/lib/server/localizedRoute';
import Conversation from '@/models/Conversation';
import { getModelConnection } from '@/lib/server/models/service';
import { isNonEmptyString, sanitizeStoredMessagesStrict } from '@/app/api/chat/utils';
import { createChatSseResponse, createConversationTurn, nextWriteTime, parseAndAuthChatRequest } from '@/app/api/chat/_streamCore';
import { collectStoredFileIds, findOwnedStoredFile, getStoredFileAbsolutePath, serializeStoredFile } from '@/lib/server/storage/service';
import { IMAGE_MIME_TYPES } from '@/lib/shared/attachments';
import { buildDirectChatSystemPrompt } from '@/lib/server/chat/systemPromptBuilder';
import { parseSystemPrompt, parseWebSearchEnabled } from '@/lib/server/chat/requestConfig';
import { normalizeProviderError, runDirectChat } from '@/lib/server/providers/directChat';
import { nativeToolEvent } from '@/lib/server/deepseek/events';
import { authorizeDeepSeekFile } from '@/lib/server/deepseek/files';
import { createScopedFileQuery } from '@/lib/server/workbench/documents';
import { buildChatMessagesFromHistory, buildCurrentUserMessage, normalizeOpenAIMessageContentParts } from '@/app/api/chat/providerMessageHelpers';
import { TEXT_CHAT_MAX_REQUEST_BYTES } from '@/lib/server/chat/routeConstants';
import { estimateChatInputTokens } from '@/lib/server/chat/tokenEstimation';
import { probeVideoDuration } from '@/lib/media/server/videoMetadata';
import { httpError, jsonError } from '@/app/api/_helpers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const MIN_CHAT_OUTPUT_TOKENS = 256;
const modelSupportsFile = (cfg, f) => f?.category === 'document' || (f?.category === 'image' && cfg.nativeInputs.includes('image') && IMAGE_MIME_TYPES.includes(f.mimeType)) || ((f?.category === 'audio' || f?.category === 'video') && cfg.nativeInputs.includes(f.category));

export const POST = localizedRoute(async (req) => {
  try {
    const init = await parseAndAuthChatRequest(req, { ratePrefix: 'chat', maxBytes: TEXT_CHAT_MAX_REQUEST_BYTES, onDbError: (e) => { console.error('[Chat] connect database:', e); return jsonError('Database connection failed', 500); } });
    if (init.error) return init.error;
    const { auth, body } = init;
    const { prompt, config, history, conversationId, mode, messages, settings, userMessageId, modelMessageId } = body;
    const connection = await getModelConnection();
    const modelConfig = connection.model;
    const model = modelConfig.id;
    const turn = await createConversationTurn({ conversationId, userId: auth.userId, mode, messages, userMessageId, modelMessageId });
    const attachments = (Array.isArray(config?.attachments) ? config.attachments : []).filter((i) => ['audio', 'video', 'document'].includes(i?.category) && isNonEmptyString(i?.fileId));
    const images = (Array.isArray(config?.images) ? config.images : []).filter((i) => isNonEmptyString(i?.fileId));
    let enableWebSearch;
    try { enableWebSearch = parseWebSearchEnabled(config?.webSearch); } catch (e) { return jsonError(e?.message || 'webSearch invalid'); }
    if (!turn.isRegenerate && !isNonEmptyString(prompt) && !images.length && !attachments.length) return jsonError('请至少输入内容或上传附件');

    const sanitizedRegen = turn.isRegenerate ? sanitizeStoredMessagesStrict(messages) : null;
    const stateById = new Map(turn.previousMessages.filter((m) => m?.id && m?.providerState).map((m) => [m.id, m.providerState]));
    const effectiveHistory = turn.isRegenerate ? sanitizedRegen : history.map((m) => (typeof m?.id === 'string' && stateById.has(m.id) ? { ...m, providerState: stateById.get(m.id) } : m));
    const referencedIds = Array.from(new Set([...collectStoredFileIds(effectiveHistory), ...images.map((i) => i.fileId), ...attachments.map((i) => i.fileId)]));
    const validated = await Promise.all(referencedIds.map((fileId) => findOwnedStoredFile({ userId: auth.userId, fileId })));
    if (validated.some((f) => !f)) return jsonError('附件不存在或无权访问');
    if (validated.some((f) => f.ownerType !== 'temporary' && !(f.ownerType === 'conversation' && turn.id && String(f.ownerId) === String(turn.id)))) return jsonError('附件已被其他内容占用');
    if (validated.some((f) => !modelSupportsFile(modelConfig, f))) return jsonError('当前模型不支持这类文件');
    await Promise.all(validated.map(async (file) => {
      if (file?.category !== 'audio' && file?.category !== 'video') return;
      const field = file.category === 'audio' ? 'audioDuration' : 'videoDuration';
      if (Number.isFinite(file[field]) && file[field] > 0) return;
      try { file[field] = await probeVideoDuration(getStoredFileAbsolutePath(file), { signal: req.signal }); }
      catch { throw httpError(`无法读取${file.category === 'audio' ? '音频' : '视频'}附件时长`); }
      await file.save();
    }));

    const fileDocMap = new Map(validated.map((f) => [f.fileId, f]));
    const fileMap = new Map(validated.map((f) => [f.fileId, serializeStoredFile(f)]));
    const historyFileIds = effectiveHistory.flatMap((m) => (Array.isArray(m?.parts) ? m.parts : []).flatMap((p) => [p?.inlineData?.fileId, p?.fileData?.fileId].filter(isNonEmptyString)));
    const estimatedInputFiles = [...historyFileIds, ...(!turn.isRegenerate ? [...images, ...attachments].map((i) => i.fileId) : [])].map((id) => fileDocMap.get(id)).filter(Boolean);
    const chatMessages = await buildChatMessagesFromHistory(effectiveHistory, { userId: auth.userId, connection, signal: req.signal });
    const dbImages = images.map((i) => fileMap.get(i.fileId)).filter((f) => f?.category === 'image');
    const dbAttachments = attachments.map((i) => fileMap.get(i.fileId)).filter((f) => f && ['audio', 'video', 'document'].includes(f.category));
    const currentContent = turn.isRegenerate ? null : await buildCurrentUserMessage({ prompt, images: dbImages, attachments: dbAttachments, userId: auth.userId, connection, signal: req.signal });
    if (!turn.isRegenerate && !currentContent.length) return jsonError('请至少输入内容或上传附件');
    const systemPrompt = await buildDirectChatSystemPrompt({ userSystemPrompt: parseSystemPrompt(config?.systemPrompt), systemPromptSuffix: parseSystemPrompt(config?.systemPromptSuffix), enableWebSearch, searchContextSection: '' });

    try {
      await turn.ensureCreated({ title: isNonEmptyString(prompt) ? prompt : (attachments[0]?.name || (config?.images?.length ? '图片对话' : 'New Chat')), model, settings: { ...(settings && typeof settings === 'object' ? settings : {}), webSearch: { enabled: enableWebSearch } } });
      const bindIds = turn.isRegenerate ? collectStoredFileIds(sanitizedRegen) : [...images, ...attachments].map((i) => i.fileId);
      if ((await turn.bindFiles(bindIds)).some((f) => !modelSupportsFile(modelConfig, f))) throw httpError('当前模型不支持这类文件');
      const writeTime = nextWriteTime(turn.writePermitTime);
      if (turn.isRegenerate) {
        turn.markRemovedAfterRegenerate(bindIds);
        await turn.writeUpdate({ $set: { messages: sanitizedRegen, model, updatedAt: writeTime } }, { fallbackTime: writeTime });
      } else {
        chatMessages.push({ role: 'user', content: normalizeOpenAIMessageContentParts(currentContent) });
        const parts = [...(isNonEmptyString(prompt) ? [{ text: prompt }] : []), ...dbImages.map((e) => ({ inlineData: { fileId: e.fileId, mimeType: e.mimeType, url: e.url } })), ...dbAttachments.map((a) => ({ fileData: { fileId: a.fileId, url: a.url, name: a.name, mimeType: a.mimeType, size: a.size, extension: a.extension, category: a.category } }))];
        await turn.writeUpdate({ $push: { messages: { id: turn.userMessageId, role: 'user', content: prompt, type: 'parts', parts } }, $set: { model, updatedAt: writeTime } }, { fallbackTime: writeTime });
      }
    } catch (prepError) { await turn.rollback().catch(() => {}); throw prepError; }

    return createChatSseResponse(req, turn.id, {
      immediateHeartbeat: true,
      async run({ isAborted, sendEvent, sendDone, closeQuietly, failStream, controller }) {
        let fullText = '';
        let fullThought = '';
        const citations = [];
        try {
          const result = await runDirectChat({
            model, connection, messages: chatMessages, system: systemPrompt, webSearchEnabled: enableWebSearch, signal: req.signal,
            generateTitle: !chatMessages.some((m) => m.role === 'assistant'),
            authorizeFile: async (id) => authorizeDeepSeekFile(id, { userId: auth.userId, connection, scopeQuery: await createScopedFileQuery({ userId: auth.userId, conversationId: turn.id, projectId: turn.conversation?.projectId ? String(turn.conversation.projectId) : null }) }),
            onNativeTool: (e) => sendEvent(nativeToolEvent(e)),
            onCitations: (items) => {
              let changed = false;
              for (const i of Array.isArray(items) ? items : []) if (i?.url && !citations.some((c) => c.url === i.url)) { citations.push({ url: i.url, title: i.title || i.url }); changed = true; }
              if (changed) sendEvent({ type: 'citations', citations });
            },
            onReplace: (v) => { fullText = v.text; fullThought = ''; citations.length = 0; sendEvent({ type: 'replace', ...v }); },
            resolveMaxOutputTokens: ({ inputPayload }) => {
              const budget = Math.min(modelConfig.defaultOutputTokens, modelConfig.contextWindow - estimateChatInputTokens({ inputPayload, files: estimatedInputFiles }));
              if (budget < MIN_CHAT_OUTPUT_TOKENS) throw httpError('对话内容超过该模型的上下文长度，请减少附件或开始新对话', 400, { publicMessage: true });
              return budget;
            },
            onText: (d) => { if (d && !isAborted()) { fullText += d; sendEvent({ type: 'text', content: d }); } },
            onThought: (d) => { if (d && !isAborted()) { fullThought += d; sendEvent({ type: 'thought', content: d }); } },
          });
          if (result.title) { await Conversation.updateOne({ _id: turn.id, userId: auth.userId, title: turn.conversation.title }, { $set: { title: result.title.slice(0, 200) } }); sendEvent({ type: 'conversation_title', title: result.title }); }
          if (isAborted()) { await turn.rollback(); closeQuietly(); return; }
          const trimmedText = fullText.trim();
          await turn.persistAndCleanup({ id: turn.modelMessageId, role: 'model', model, content: trimmedText, thought: fullThought.trim(), type: 'text', parts: [{ text: trimmedText }], ...(citations.length ? { citations } : {}), ...(result.providerState ? { providerState: result.providerState } : {}) });
          if (isAborted()) { await turn.rollback({ includePersisted: true }); closeQuietly(); return; }
          await turn.cleanupRemovedFiles();
          sendDone();
          controller.close();
        } catch (err) {
          const error = normalizeProviderError(err);
          if (isAborted()) { await turn.rollback({ includePersisted: true }).catch(() => {}); closeQuietly(); return; }
          await turn.rollback().catch(() => {});
          const message = error?.publicMessage === true || (Number.isInteger(error?.status) && error.status >= 400 && error.status < 500) ? error.message : '发送消息失败';
          failStream({ type: 'stream_error', message, messagePersisted: turn.persisted }, error);
        }
      },
    });
  } catch (error) {
    console.error('[Chat] handle chat request:', error);
    const status = Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599 ? error.status : 500;
    return status === 401 ? jsonError('模型服务认证失败，请检查接口配置', 500) : jsonError(status < 500 || error?.publicMessage ? error.message : '发送消息失败', status);
  }
});
