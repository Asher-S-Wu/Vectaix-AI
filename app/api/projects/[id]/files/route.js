import { listProjectFiles, uploadProjectDocument, MAX_DOCUMENT_BYTES } from '@/lib/server/workbench/documents';
import { readSingleUploadFile, wb } from '@/app/api/_helpers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = wb(async (userId, _req, ctx) => Response.json({ files: await listProjectFiles({ userId, projectId: (await ctx.params).id }) }));
export const POST = wb(async (userId, req, ctx) => {
  const file = await readSingleUploadFile(req, MAX_DOCUMENT_BYTES + 64 * 1024);
  return Response.json({ file: await uploadProjectDocument({ userId, projectId: (await ctx.params).id, file }) }, { status: 201 });
});
