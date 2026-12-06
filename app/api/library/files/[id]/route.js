import { readBody } from '@/lib/server/workbench/apiHelpers';
import { updateFile, requireFile, fileMetadata, readText, deleteLibraryFile } from '@/lib/server/files/service';
import { wb } from '@/app/api/_helpers';

export const GET = wb(async (userId, req, ctx) => {
  const { id } = await ctx.params;
  return Response.json({ file: fileMetadata(await requireFile(userId, id)), ...(new URL(req.url).searchParams.has('text') ? { content: await readText(userId, id) } : {}) });
});
export const PATCH = wb(async (userId, req, ctx) => Response.json({ file: await updateFile(userId, (await ctx.params).id, await readBody(req)) }));
export const DELETE = wb(async (userId, _req, ctx) => { await deleteLibraryFile(userId, (await ctx.params).id); return Response.json({ ok: true }); });
