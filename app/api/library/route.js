import { readBody } from '@/lib/server/workbench/apiHelpers';
import { listLibrary, deleteLibraryFiles } from '@/lib/server/files/service';
import { wb } from '@/app/api/_helpers';

export const GET = wb(async (userId, req) => Response.json(await listLibrary(userId, new URL(req.url).searchParams.get('folderId'))));
export const DELETE = wb(async (userId, req) => { await deleteLibraryFiles(userId, (await readBody(req)).fileIds); return Response.json({ ok: true }); });
