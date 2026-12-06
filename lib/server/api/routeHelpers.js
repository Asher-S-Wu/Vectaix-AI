import dbConnect from "@/lib/db";
import User from "@/models/User";
import { getAuthPayload } from "@/lib/auth";

const jsonError = (error, status = 400) => Response.json({ error }, { status });
export const assertRequestSize = (req, maxBytes, msg = "Request too large") => (Number(req.headers.get("content-length")) > maxBytes ? jsonError(msg, 413) : null);
export const unauthorizedResponse = (m = "Unauthorized") => jsonError(m, 401);
export const forbiddenResponse = (m = "无权限") => jsonError(m, 403);
export const invalidJsonResponse = (m = "请求体格式错误") => jsonError(m, 400);
async function readRequestBytes(req, maxBytes) {
  const reader = req.body?.getReader?.();
  if (!reader) { const b = new Uint8Array(await req.arrayBuffer()); return b.byteLength > maxBytes ? null : b; }
  const chunks = []; let total = 0;
  for (let next = await reader.read(); !next.done; next = await reader.read()) { if ((total += next.value.byteLength) > maxBytes) { await reader.cancel().catch(() => {}); return null; } chunks.push(next.value); }
  return Buffer.concat(chunks, total);
}
export async function parseJsonRequest(req, errorMessage = "Invalid JSON", maxBytes = null) {
  try {
    if (Number.isFinite(maxBytes) && maxBytes > 0) { const bytes = await readRequestBytes(req, maxBytes); return bytes ? { ok: true, body: JSON.parse(new TextDecoder().decode(bytes)) } : { ok: false, body: null, response: jsonError("Request too large", 413) }; }
    return { ok: true, body: await req.json() };
  } catch { return { ok: false, body: null, response: jsonError(errorMessage, 400) }; }
}
export async function requireUserRecord({ connectDb = true, select = "_id email", request } = {}) {
  if (connectDb) await dbConnect();
  const payload = await getAuthPayload(request);
  if (!payload?.userId) return null;
  const user = select ? await User.findOne({ _id: payload.userId, deletionInProgress: { $ne: true } }).select(select).lean() : null;
  return select && !user ? null : { payload, user };
}
