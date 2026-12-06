import { localizedRoute } from '@/lib/server/localizedRoute';
import dbConnect from '@/lib/db';
import User from '@/models/User';
import { getAuthPayload } from '@/lib/auth';
import { getUserAccessFlags, requireAdmin } from '@/lib/admin';
import { getClientIP, rateLimit } from '@/lib/rateLimit';
import { assertRequestSize, parseJsonRequest, requireUserRecord } from '@/lib/server/api/routeHelpers';
import { workbenchError, workbenchRoute } from '@/lib/server/workbench/apiHelpers';
import { readMultipart } from '@/lib/server/files/uploads';
import { beginMediaWriteLease, endMediaWriteLease } from '@/lib/media/server/userOperationLeases';

export const NO_STORE = { 'Cache-Control': 'no-store' };
export const httpError = (message, status = 400, extra = {}) => Object.assign(new Error(message), { status }, extra);
export const jsonError = (error, status = 400, init) => Response.json({ error }, { status, ...init });
export const serializeAuthUser = (user) => ({ id: String(user._id), email: user.email, ...getUserAccessFlags(user) });
export const wb = (fn) => localizedRoute((req, ctx) => workbenchRoute(req, (userId, session) => fn(userId, req, ctx, session)));

export async function readSingleUploadFile(req, maxBytes) {
  const form = await readMultipart(req, maxBytes);
  if (form.getAll('file').length !== 1 || [...form.keys()].some((k) => k !== 'file')) throw workbenchError('每次只能上传一个文件');
  return form.get('file');
}

export function checkRateLimit(req, prefix, config, message, { remaining = false, keySuffix = '' } = {}) {
  const key = keySuffix ? `${prefix}:${keySuffix}:${getClientIP(req)}` : `${prefix}:${getClientIP(req)}`;
  const { success, resetTime } = rateLimit(key, config);
  if (success) return null;
  const headers = { 'Retry-After': String(Math.ceil((resetTime - Date.now()) / 1000)), ...(remaining ? { 'X-RateLimit-Remaining': '0' } : {}) };
  return Response.json({ error: message }, { status: 429, headers });
}

export async function requireAuth(req, { connectDb = true, select = null, message = 'Unauthorized' } = {}) {
  const auth = await requireUserRecord({ request: req, connectDb, select });
  if (!auth?.payload) throw httpError(message, 401);
  return auth;
}

export async function requireAdminUser(req) {
  const admin = await requireAdmin(req);
  if (!admin) throw httpError('无权限', 403);
  return admin;
}

export async function readAuthedUserWithBody(req) {
  await dbConnect();
  const auth = await getAuthPayload(req);
  if (!auth) throw httpError('登录已过期，请重新登录', 401);
  const parsed = await parseJsonRequest(req, '请求体格式错误');
  if (!parsed.ok) return { response: parsed.response };
  return { auth, body: parsed.body || {}, loadUser: async () => { const u = await User.findOne({ _id: auth.userId }); if (!u) throw httpError('用户不存在', 404); return u; } };
}

export async function readJson(req, { errorMessage = '请求体格式错误', maxBytes = null, checkLength = false } = {}) {
  if (checkLength && maxBytes) {
    const oversize = assertRequestSize(req, maxBytes);
    if (oversize) return { ok: false, response: oversize };
  }
  return parseJsonRequest(req, errorMessage, maxBytes);
}

export async function withMediaLease(userId, label, fn) {
  const lease = await beginMediaWriteLease(userId);
  try { return await fn(lease); }
  finally { await endMediaWriteLease(lease).catch((e) => console.error(`[${label}] release media lease:`, e)); }
}

export function mediaPost(fallback, fn) {
  return localizedRoute(async (req) => {
    try {
      const user = await getAuthPayload(req);
      if (!user) return Response.json({ success: false, message: '未登录' }, { status: 401 });
      await dbConnect();
      return await fn(String(user.userId), req);
    } catch (error) {
      return Response.json({ success: false, message: error.status === 413 ? error.message : fallback }, { status: error.status === 413 ? 413 : 500 });
    }
  });
}

export function apiRoute(handler, { fallback = '操作失败，请稍后再试', logPrefix, headers, includeStatusCode = false, defaultStatus = 500 } = {}) {
  return localizedRoute(async (req, context) => {
    try { return await handler(req, context); }
    catch (error) {
      const raw = includeStatusCode ? (error?.status ?? error?.statusCode) : error?.status;
      const status = Number.isInteger(raw) && raw >= 400 && raw <= 599 ? raw : defaultStatus;
      if (logPrefix && status >= 500) console.error(logPrefix, { errorType: error?.name || 'Error', code: error?.code || '' });
      const message = (raw && status < 500) || error?.publicMessage === true ? error.message : fallback;
      return Response.json({ error: message }, { status, ...(headers ? { headers } : {}) });
    }
  });
}
