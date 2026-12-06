import Conversation from '@/models/Conversation';
import { workbenchError, readBody, requireObjectId } from '@/lib/server/workbench/apiHelpers';
import { listProjectFiles, uploadConversationDocument, deleteConversationDocument, MAX_DOCUMENT_BYTES } from '@/lib/server/workbench/documents';
import { readSingleUploadFile, wb } from '@/app/api/_helpers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function scope(userId, ctx) {
  const { id } = await ctx.params;
  requireObjectId(id);
  const conv = await Conversation.findOne({ _id: id, userId }).select('projectId').lean();
  if (!conv) throw workbenchError('对话不存在', 404);
  return { userId, conversationId: id, projectId: conv.projectId ? String(conv.projectId) : null };
}

export const GET = wb(async (userId, _req, ctx) => Response.json({ files: await listProjectFiles(await scope(userId, ctx)) }));
export const POST = wb(async (userId, req, ctx) => Response.json({ file: await uploadConversationDocument({ ...(await scope(userId, ctx)), file: await readSingleUploadFile(req, MAX_DOCUMENT_BYTES + 64 * 1024) }) }, { status: 201 }));
export const DELETE = wb(async (userId, req, ctx) => {
  const current = await scope(userId, ctx);
  const { fileId } = await readBody(req);
  if (typeof fileId !== 'string') throw workbenchError('文件编号无效');
  await deleteConversationDocument({ ...current, fileId });
  return Response.json({ success: true });
});
