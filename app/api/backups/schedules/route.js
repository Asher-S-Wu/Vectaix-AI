import BackupSchedule from '@/models/BackupSchedule';
import { readBody } from '@/lib/server/workbench/apiHelpers';
import { saveSchedule } from '@/lib/server/backups/service';
import { wb } from '@/app/api/_helpers';

export const GET = wb(async (userId) => Response.json({ schedules: await BackupSchedule.find({ userId }).sort({ createdAt: 1 }).lean() }));
export const POST = wb(async (userId, req) => Response.json({ schedule: await saveSchedule(userId, await readBody(req)) }));
