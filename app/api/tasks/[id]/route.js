import { ownedTask } from '@/lib/server/workbench/tasks';
import { wb } from '@/app/api/_helpers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = wb(async (userId, _req, ctx) => Response.json({ task: await ownedTask(userId, (await ctx.params).id) }));
