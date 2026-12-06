import BackupJob from '@/models/BackupJob';
import { readBody } from '@/lib/server/workbench/apiHelpers';
import { createBackup } from '@/lib/server/backups/service';
import { wb } from '@/app/api/_helpers';

export const GET = wb(async (userId) => Response.json({ jobs: await BackupJob.find({ userId }).sort({ createdAt: -1 }).limit(100).lean() }));
export const POST = wb(async (userId, req) => Response.json({ job: await createBackup(userId, await readBody(req)) }, { status: 201 }));
