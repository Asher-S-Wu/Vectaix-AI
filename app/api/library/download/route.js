import { Readable } from 'node:stream';
import { readBody } from '@/lib/server/workbench/apiHelpers';
import { downloadFiles } from '@/lib/server/files/service';
import { wb } from '@/app/api/_helpers';

export const POST = wb(async (userId, req) => new Response(Readable.toWeb(await downloadFiles(userId, (await readBody(req)).fileIds)), {
  headers: { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="files.zip"' },
}));
