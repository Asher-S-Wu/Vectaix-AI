import { localizedRoute } from '@/lib/server/localizedRoute';
import { Readable } from 'node:stream';
import { stat } from 'node:fs/promises';
import { getAuthPayload } from '@/lib/auth';
import dbConnect from '@/lib/db';
import { createStoredFileReadStream, deleteOwnedTemporaryFile, findOwnedStoredFile, getStoredFileAbsolutePath, normalizeFileId } from '@/lib/server/storage/service';
import { jsonError } from '@/app/api/_helpers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function getOwnedFile(request, context) {
  const auth = await getAuthPayload(request);
  if (!auth?.userId) return { error: jsonError('未登录', 401) };
  const fileId = normalizeFileId((await context.params)?.fileId);
  if (!fileId) return { error: jsonError('文件不存在', 404) };
  await dbConnect();
  const file = await findOwnedStoredFile({ userId: auth.userId, fileId });
  return file ? { auth, file } : { error: jsonError('文件不存在', 404) };
}

function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : size - Math.min(Number(m[2]), size);
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start <= end && start < size ? { start, end } : null;
}

async function serve(request, context, headOnly = false) {
  const owned = await getOwnedFile(request, context);
  if (owned.error) return owned.error;
  const { file } = owned;
  try {
    const { size, mtime } = await stat(getStoredFileAbsolutePath(file));
    const requestedRange = request.headers.get('range');
    const range = requestedRange ? parseRange(requestedRange, size) : null;
    if (requestedRange && !range) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    const encoded = encodeURIComponent(String(file.originalName || 'file')).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    const download = file.category === 'document' || new URL(request.url).searchParams.get('download') === '1';
    const headers = new Headers({
      'Content-Type': file.mimeType || 'application/octet-stream', 'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encoded}`,
      'Cache-Control': 'private, no-store', 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff',
      'Last-Modified': mtime.toUTCString(), 'Content-Length': String(range ? range.end - range.start + 1 : size),
    });
    if (file.category === 'document') headers.set('Content-Security-Policy', "sandbox; default-src 'none'");
    if (range) headers.set('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
    return new Response(headOnly ? null : Readable.toWeb(createStoredFileReadStream(file, range || undefined)), { status: range ? 206 : 200, headers });
  } catch (error) { console.error('[Storage] serve file:', error); return jsonError('读取文件失败', 500); }
}

export const GET = localizedRoute((req, ctx) => serve(req, ctx, false));
export const HEAD = (req, ctx) => serve(req, ctx, true);
export const DELETE = localizedRoute(async (req, ctx) => {
  const owned = await getOwnedFile(req, ctx);
  if (owned.error) return owned.error;
  if (owned.file.ownerType !== 'temporary') return jsonError('已使用的文件不能直接删除', 409);
  return (await deleteOwnedTemporaryFile({ userId: owned.auth.userId, fileId: owned.file.fileId })) ? Response.json({ success: true }) : jsonError('文件不存在或正在使用', 409);
});
