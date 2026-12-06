import { deleteBackup } from '@/lib/server/backups/service';
import { wb } from '@/app/api/_helpers';

export const DELETE = wb(async (userId, _req, ctx) => { await deleteBackup(userId, (await ctx.params).id); return Response.json({ ok: true }); });
