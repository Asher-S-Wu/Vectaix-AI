import Conversation from '@/models/Conversation';
import { requireProject } from '@/lib/server/workbench/catalog';
import { sanitizeImportedConversation } from '@/lib/server/conversations/sanitize';
import { bindStoredFiles, collectStoredFileIds } from '@/lib/server/storage/service';
import { TEXT_CHAT_MAX_REQUEST_BYTES } from '@/lib/server/chat/routeConstants';
import { assertRequestSize, parseJsonRequest } from '@/lib/server/api/routeHelpers';
import { apiRoute, requireAuth } from '@/app/api/_helpers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = apiRoute(async (req) => {
  const { payload: user } = await requireAuth(req);
  const query = { userId: user.userId };
  const params = new URL(req.url).searchParams;
  if (params.has('projectId')) {
    const projectId = params.get('projectId');
    if (projectId && projectId !== 'null') await requireProject(user.userId, projectId);
    query.projectId = projectId && projectId !== 'null' ? projectId : null;
  }
  const conversations = await Conversation.find(query).sort({ pinned: -1, updatedAt: -1 }).select('title model updatedAt pinned projectId').lean();
  return Response.json({ conversations });
}, { fallback: 'Internal Server Error', logPrefix: '[Conversations] Fetch failed:' });

export const POST = apiRoute(async (req) => {
  const oversize = assertRequestSize(req, TEXT_CHAT_MAX_REQUEST_BYTES);
  if (oversize) return oversize;
  const { payload: user } = await requireAuth(req);
  const parsed = await parseJsonRequest(req, 'Invalid JSON', TEXT_CHAT_MAX_REQUEST_BYTES);
  if (!parsed.ok) return parsed.response;
  try {
    const body = parsed.body;
    const input = sanitizeImportedConversation(body, 0, user.userId);
    const projectId = body.projectId === undefined ? null : body.projectId;
    if (projectId !== null) await requireProject(user.userId, projectId);
    const created = await Conversation.create({ ...input, projectId, pinned: Boolean(input.pinned), updatedAt: new Date() });
    try { await bindStoredFiles({ userId: user.userId, fileIds: collectStoredFileIds(input.messages), ownerType: 'conversation', ownerId: created._id }); }
    catch (error) { await Conversation.deleteOne({ _id: created._id, userId: user.userId }); throw error; }
    return Response.json({ conversation: created.toObject() });
  } catch (error) { return Response.json({ error: error?.message || '创建对话失败' }, { status: error.status || 400 }); }
});
