import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { backupDownload } from '@/lib/server/backups/service';
import { wb } from '@/app/api/_helpers';

export const GET = wb(async (userId, _req, ctx) => {
  const file = await backupDownload(userId, (await ctx.params).id);
  return new Response(Readable.toWeb(createReadStream(file.path)), {
    headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${file.filename}"`, 'Cache-Control': 'no-store' },
  });
});
