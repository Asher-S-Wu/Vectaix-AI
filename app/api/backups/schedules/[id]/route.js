import BackupSchedule from '@/models/BackupSchedule';
import { readBody, requireObjectId } from '@/lib/server/workbench/apiHelpers';
import { saveSchedule, setScheduleEnabled } from '@/lib/server/backups/service';
import { wb } from '@/app/api/_helpers';

export const PUT = wb(async (userId, req, ctx) => Response.json({ schedule: await saveSchedule(userId, await readBody(req), (await ctx.params).id) }));
export const PATCH = wb(async (userId, req, ctx) => Response.json({ schedule: await setScheduleEnabled(userId, (await ctx.params).id, (await readBody(req)).enabled) }));
export const DELETE = wb(async (userId, _req, ctx) => {
  const { id } = await ctx.params;
  requireObjectId(id);
  await BackupSchedule.deleteOne({ _id: id, userId });
  return Response.json({ ok: true });
});
