import { listApprovals } from '@/lib/server/workbench/approvals';
import { wb } from '@/app/api/_helpers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = wb(async (userId, _req, ctx) => Response.json({ approvals: await listApprovals(userId, (await ctx.params).id) }));
