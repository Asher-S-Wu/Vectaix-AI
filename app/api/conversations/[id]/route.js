import {
  deleteConversationForUser, getConversationForUser, isValidConversationId,
  updateConversationForUser, updateConversationMessageTimeline,
} from '@/lib/server/conversations/service';
import { TEXT_CHAT_MAX_REQUEST_BYTES } from '@/lib/server/chat/routeConstants';
import { assertRequestSize, parseJsonRequest } from '@/lib/server/api/routeHelpers';
import { apiRoute, httpError, jsonError, requireAuth } from '@/app/api/_helpers';

async function resolveConv(req, context, withBody = false) {
  const { id } = await context.params;
  if (!isValidConversationId(id)) throw httpError('Invalid id');
  if (withBody) { const oversize = assertRequestSize(req, TEXT_CHAT_MAX_REQUEST_BYTES); if (oversize) return { response: oversize }; }
  const { payload: user } = await requireAuth(req);
  if (!withBody) return { id, user };
  const parsed = await parseJsonRequest(req, 'Invalid JSON', TEXT_CHAT_MAX_REQUEST_BYTES);
  return parsed.ok ? { id, user, body: parsed.body } : { response: parsed.response };
}

export const GET = apiRoute(async (req, ctx) => {
  const { id, user } = await resolveConv(req, ctx);
  const conversation = await getConversationForUser(id, user.userId);
  if (!conversation) throw httpError('Not found', 404);
  return Response.json({ conversation });
});

export const DELETE = apiRoute(async (req, ctx) => {
  const { id, user } = await resolveConv(req, ctx);
  if (!await getConversationForUser(id, user.userId)) throw httpError('Not found', 404);
  await deleteConversationForUser(id, user.userId);
  return Response.json({ success: true });
}, { fallback: '删除对话失败' });

export const PUT = apiRoute(async (req, ctx) => {
  const { id, user, body, response } = await resolveConv(req, ctx, true);
  if (response) return response;
  try {
    const conv = await updateConversationForUser(id, user.userId, body);
    const next = conv?.toObject?.() || conv;
    return next ? Response.json({ conversation: next }) : jsonError('Not found', 404);
  } catch (error) { return jsonError(error?.message || '更新失败', error.status || 400); }
});

export const PATCH = apiRoute(async (req, ctx) => {
  const { id, user, body, response } = await resolveConv(req, ctx, true);
  if (response) return response;
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((k) => k !== 'messageId' && k !== 'thinkingTimeline') || !Object.hasOwn(body, 'messageId') || !Object.hasOwn(body, 'thinkingTimeline')) return jsonError('Invalid message patch');
  try { return await updateConversationMessageTimeline(id, user.userId, body) ? Response.json({ success: true }) : jsonError('Not found', 404); }
  catch (error) { return jsonError(error?.message || '更新失败'); }
});
