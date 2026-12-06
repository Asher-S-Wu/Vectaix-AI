import dbConnect from '@/lib/db';
import Conversation from '@/models/Conversation';
import User from '@/models/User';
import { getAuthPayload } from '@/lib/auth';
import { getModelConfig } from '@/lib/shared/models';
import { isValidConversationId } from '@/lib/server/conversations/service';
import { bindStoredFiles, collectStoredFileIds, deleteStoredFilesByIds } from '@/lib/server/storage/service';
import { CHAT_RATE_LIMIT, HEARTBEAT_INTERVAL_MS, SSE_PADDING } from '@/lib/server/chat/routeConstants';
import { generateMessageId, isNonEmptyString } from '@/app/api/chat/utils';
import { checkRateLimit, httpError, jsonError, readJson } from '@/app/api/_helpers';

export const CONVERSATION_WRITE_CONFLICT_ERROR = '当前对话已被其他请求更新，请重试';
export const nextWriteTime = (permit) => new Date(Math.max(Date.now(), (Number.isFinite(permit) ? permit : 0) + 1));

export async function parseAndAuthChatRequest(req, { ratePrefix, maxBytes, validateBody, leanUser = false, onDbError }) {
  const parsed = await readJson(req, { errorMessage: 'Invalid JSON in request body', maxBytes, checkLength: true });
  if (!parsed.ok) return { error: parsed.response };
  const body = parsed.body;
  const customErr = validateBody?.(body);
  if (customErr) return { error: customErr };
  if (typeof body.prompt !== 'string') return { error: jsonError('Prompt is required') };
  if (!Array.isArray(body.history)) return { error: jsonError('history must be an array') };
  const auth = await getAuthPayload(req);
  if (!auth) return { error: jsonError('Unauthorized', 401) };
  const limited = checkRateLimit(req, ratePrefix, CHAT_RATE_LIMIT, '请求过于频繁，请稍后再试', { remaining: true, keySuffix: auth.userId });
  if (limited) return { error: limited };
  try {
    await dbConnect();
    const userDoc = leanUser ? await User.findById(auth.userId).select('_id').lean() : await User.findById(auth.userId);
    if (!userDoc) return { error: jsonError('Unauthorized', 401) };
  } catch (dbError) {
    if (onDbError) return { error: onDbError(dbError) };
    throw dbError;
  }
  return { auth, body };
}

export async function createConversationTurn({ conversationId, userId, expectedMediaType = null, mode, messages, userMessageId, modelMessageId }) {
  let conversation = null;
  if (conversationId) {
    if (!isValidConversationId(conversationId)) throw httpError('Invalid id', 400);
    conversation = await Conversation.findOne({ _id: conversationId, userId }).lean();
    if (!conversation) throw httpError('Not found', 404);
    if ((getModelConfig(conversation.model)?.mediaType ?? null) !== expectedMediaType) throw httpError('当前对话与所选模型不匹配', 400);
  }
  const turn = {
    id: conversationId || null, conversation, created: false, persisted: false,
    isRegenerate: mode === 'regenerate' && Boolean(conversationId) && Array.isArray(messages),
    previousMessages: Array.isArray(conversation?.messages) ? conversation.messages : [],
    userMessageId: isNonEmptyString(userMessageId) ? userMessageId.trim() : generateMessageId(),
    modelMessageId: isNonEmptyString(modelMessageId) ? modelMessageId.trim() : generateMessageId(),
    writePermitTime: conversation?.updatedAt ? new Date(conversation.updatedAt).getTime() : null,
    newlyBoundFileIds: [], removedFileIds: [],
    condition: (usePermit = true) => (usePermit && turn.writePermitTime ? { _id: turn.id, userId, updatedAt: new Date(turn.writePermitTime) } : { _id: turn.id, userId }),
    async ensureCreated({ title, model, settings }) {
      if (turn.id) return;
      const doc = await Conversation.create({ userId, title: title.length > 30 ? `${title.slice(0, 30)}…` : title, model, ...(settings ? { settings } : {}), messages: [] });
      turn.id = doc._id.toString();
      turn.conversation = doc.toObject();
      turn.created = true;
      turn.previousMessages = [];
      turn.writePermitTime = (turn.conversation.updatedAt ? new Date(turn.conversation.updatedAt) : new Date()).getTime();
    },
    async bindFiles(fileIds) {
      if (!fileIds.length) return [];
      const bound = await bindStoredFiles({ userId, fileIds, ownerType: 'conversation', ownerId: turn.id });
      turn.newlyBoundFileIds = bound.filter((f) => f.ownerType === 'temporary').map((f) => f.fileId);
      return bound;
    },
    markRemovedAfterRegenerate(nextIds) { const s = new Set(nextIds); turn.removedFileIds = collectStoredFileIds(turn.previousMessages).filter((id) => !s.has(id)); },
    async writeUpdate(updateOp, { usePermit = true, fallbackTime } = {}) {
      const updated = await Conversation.findOneAndUpdate(turn.condition(usePermit), updateOp, { new: true }).select('updatedAt');
      if (!updated) throw httpError('Not found', 404);
      turn.writePermitTime = updated.updatedAt?.getTime?.() ?? fallbackTime.getTime();
    },
    async persistAndCleanup(modelMessage, { updatedAt = nextWriteTime(turn.writePermitTime) } = {}) {
      const persisted = await Conversation.findOneAndUpdate(turn.condition(true), { $push: { messages: modelMessage }, $set: { updatedAt } }, { new: true }).select('updatedAt');
      if (!persisted) throw httpError(CONVERSATION_WRITE_CONFLICT_ERROR, 409);
      turn.persisted = true;
      turn.writePermitTime = persisted.updatedAt?.getTime?.() ?? Date.now();
    },
    async cleanupRemovedFiles() { if (turn.removedFileIds.length) await deleteStoredFilesByIds({ userId, fileIds: turn.removedFileIds, ownerType: 'conversation', ownerId: turn.id }); },
    async rollback({ includePersisted = false, extraFileIds = [] } = {}) {
      if (!turn.id || (turn.persisted && !includePersisted)) return false;
      const cond = turn.condition(true);
      const updatedAt = nextWriteTime(turn.writePermitTime);
      const ids = [turn.userMessageId, turn.modelMessageId].filter(Boolean);
      const ok = turn.created ? (await Conversation.deleteOne(cond))?.deletedCount > 0
        : turn.isRegenerate ? Boolean(await Conversation.findOneAndUpdate(cond, { $set: { messages: turn.previousMessages, updatedAt } }))
          : ids.length > 0 && Boolean(await Conversation.findOneAndUpdate(cond, { $pull: { messages: { id: { $in: ids } } }, $set: { updatedAt } }));
      if (ok) await deleteStoredFilesByIds({ userId, fileIds: [...turn.newlyBoundFileIds, ...extraFileIds], ownerType: 'conversation', ownerId: turn.id });
      return ok;
    },
  };
  return turn;
}

export function createChatSseResponse(req, conversationId, { immediateHeartbeat = false, onCleanup, run }) {
  const encoder = new TextEncoder();
  let aborted = req.signal.aborted;
  const onAbort = () => { aborted = true; };
  req.signal.addEventListener('abort', onAbort, { once: true });
  let paddingSent = false;
  let timer = null;
  const stream = new ReadableStream({
    async start(controller) {
      const enqueue = (chunk) => controller.enqueue(encoder.encode(chunk));
      const writeEvent = (payload) => { const pad = paddingSent ? '' : SSE_PADDING; paddingSent = true; enqueue(`data: ${JSON.stringify(payload)}${pad}\n\n`); };
      const sendEvent = (payload) => { if (!aborted) writeEvent(payload); };
      const sendDone = (force = false) => { if (force || !aborted) enqueue('data: [DONE]\n\n'); };
      const closeQuietly = () => { try { controller.close(); } catch { /* ignore */ } };
      const failStream = (payload, err) => { try { writeEvent(payload); sendDone(true); controller.close(); } catch { controller.error(err); } };
      const ping = () => { try { if (!aborted) enqueue(`: ping ${Date.now()}\n\n`); } catch { /* ignore */ } };
      try {
        timer = setInterval(ping, HEARTBEAT_INTERVAL_MS);
        if (immediateHeartbeat) ping();
        await run({ isAborted: () => aborted, sendEvent, sendDone, closeQuietly, failStream, controller });
      } finally {
        if (timer) clearInterval(timer);
        req.signal.removeEventListener('abort', onAbort);
        if (onCleanup) await onCleanup();
      }
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no', ...(conversationId ? { 'X-Conversation-Id': conversationId } : {}) } });
}
