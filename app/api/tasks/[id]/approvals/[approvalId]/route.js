import { readBody } from '@/lib/server/workbench/apiHelpers';
import { decideApproval } from '@/lib/server/workbench/approvals';
import { wb } from '@/app/api/_helpers';

export const runtime = 'nodejs';
export const POST = wb(async (userId, req, ctx) => {
  const { id, approvalId } = await ctx.params;
  return Response.json({ approval: await decideApproval(userId, id, approvalId, (await readBody(req)).decision) });
});
