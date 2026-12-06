import { readBody } from '@/lib/server/workbench/apiHelpers';
import { updateFolder, deleteFolder } from '@/lib/server/files/service';
import { wb } from '@/app/api/_helpers';

export const PATCH = wb(async (userId, req, ctx) => Response.json({ folder: await updateFolder(userId, (await ctx.params).id, await readBody(req)) }));
export const DELETE = wb(async (userId, _req, ctx) => { await deleteFolder(userId, (await ctx.params).id); return Response.json({ ok: true }); });
