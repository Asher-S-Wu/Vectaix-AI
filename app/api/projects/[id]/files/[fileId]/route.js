import { deleteProjectDocument, readProjectDocument } from '@/lib/server/workbench/documents';
import { wb } from '@/app/api/_helpers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = wb(async (userId, req, ctx) => {
  const { id, fileId } = await ctx.params;
  const q = new URL(req.url).searchParams;
  return Response.json(await readProjectDocument({ userId, projectId: id, fileId, offset: q.has('offset') ? Number(q.get('offset')) : 0, limit: q.has('limit') ? Number(q.get('limit')) : 12 }));
});
export const DELETE = wb(async (userId, _req, ctx) => {
  const { id, fileId } = await ctx.params;
  await deleteProjectDocument({ userId, projectId: id, fileId });
  return Response.json({ success: true });
});
