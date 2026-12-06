import { readApprovalSnapshot } from '@/lib/server/workbench/approvals';
import { wb } from '@/app/api/_helpers';

export const runtime = 'nodejs';
export const GET = wb(async (userId, _req, ctx) => {
  const { id, approvalId } = await ctx.params;
  const file = await readApprovalSnapshot(userId, id, approvalId);
  return new Response(file.input, {
    headers: { 'Content-Type': file.mimeType || 'application/octet-stream', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
});
