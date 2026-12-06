import { readMultipart } from '@/lib/server/files/uploads';
import { inspectBackup } from '@/lib/server/backups/service';
import { wb } from '@/app/api/_helpers';

export const POST = wb(async (userId, req) => {
  const body = await readMultipart(req, 520 * 1024 * 1024);
  return Response.json(await inspectBackup(userId, body.get('file'), body.get('password')));
});
