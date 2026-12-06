import { readBody } from '@/lib/server/workbench/apiHelpers';
import { listRemoteFiles, readRemoteFile, importRemoteFile, writeRemoteStoredFile } from '@/lib/server/integrations/remotes';
import { assertExternalToolsEnabled } from '@/lib/server/integrations/connections';
import { httpError, wb } from '@/app/api/_helpers';

export const runtime = 'nodejs';
export const GET = wb(async (userId, req, ctx) => {
  await assertExternalToolsEnabled(userId);
  const q = new URL(req.url).searchParams;
  const args = { userId, connectionId: (await ctx.params).id, path: q.get('path') || '' };
  return Response.json(q.get('read') === 'true' ? { text: (await readRemoteFile(args)).toString('utf8').slice(0, 200000) } : { files: await listRemoteFiles(args) });
});
export const POST = wb(async (userId, req, ctx) => {
  await assertExternalToolsEnabled(userId);
  const body = await readBody(req);
  const args = { userId, connectionId: (await ctx.params).id, path: body.path, fileId: body.fileId, destinationPath: body.destinationPath };
  if (body.action === 'import') return Response.json({ file: await importRemoteFile(args) });
  if (body.action === 'write' && body.confirmed === true) return Response.json(await writeRemoteStoredFile(args));
  throw httpError('写回远端文件需要明确确认');
});
