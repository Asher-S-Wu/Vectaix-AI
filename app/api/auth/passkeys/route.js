import { cookies } from 'next/headers';
import dbConnect from '@/lib/db';
import { getAuthPayload, startAuthSession } from '@/lib/auth';
import { parseJsonRequest } from '@/lib/server/api/routeHelpers';
import { rateLimit, getClientIP } from '@/lib/rateLimit';
import { registrationOptions, registerPasskey, authenticationOptions, authenticatePasskey } from '@/lib/server/auth/passkeys';
import Passkey from '@/models/Passkey';
import { apiRoute, httpError, jsonError, serializeAuthUser } from '@/app/api/_helpers';

const COOKIE_OPTS = { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: '/api/auth/passkeys' };
const mustLogin = async (req) => { const a = await getAuthPayload(req); if (!a) throw httpError('请先登录', 401); return a; };

export const GET = apiRoute(async (req) => Response.json({ passkeys: await Passkey.find({ userId: (await mustLogin(req)).userId }).select('name createdAt lastUsedAt').lean() }));
export const DELETE = apiRoute(async (req) => {
  const auth = await mustLogin(req);
  const parsed = await parseJsonRequest(req, '请求内容无效', 1024);
  if (!parsed.ok) return parsed.response;
  if (!/^[a-f\d]{24}$/i.test(parsed.body?.id) || !(await Passkey.deleteOne({ _id: parsed.body.id, userId: auth.userId })).deletedCount) throw httpError('通行密钥不存在', 404);
  return Response.json({ success: true });
});
export const POST = apiRoute(async (req) => {
  if (!rateLimit(`passkey:${getClientIP(req)}`, { limit: 20, windowMs: 60000 }).success) return jsonError('尝试次数过多，请稍后再试', 429);
  const parsed = await parseJsonRequest(req, '请求内容无效', 65536);
  if (!parsed.ok) return parsed.response;
  const { action, challengeId, response, name } = parsed.body;
  await dbConnect();
  if (action === 'authentication-options') {
    const result = await authenticationOptions();
    (await cookies()).set('passkey_challenge', result.challengeId, { ...COOKIE_OPTS, maxAge: 300 });
    return Response.json(result);
  }
  if (action === 'authentication-verify') {
    const jar = await cookies();
    if (!challengeId || jar.get('passkey_challenge')?.value !== challengeId) return jsonError('验证已过期，请重新开始');
    jar.set('passkey_challenge', '', { ...COOKIE_OPTS, maxAge: 0 });
    const user = await authenticatePasskey(challengeId, response);
    await startAuthSession(user._id);
    return Response.json({ success: true, user: serializeAuthUser(user) });
  }
  const auth = await mustLogin(req);
  if (action === 'registration-options') return Response.json(await registrationOptions(auth, name));
  if (action === 'registration-verify') { await registerPasskey(auth, challengeId, response); return Response.json({ success: true }); }
  return jsonError('不支持的通行密钥操作');
}, { fallback: '通行密钥验证未完成，请检查网站地址和设备支持情况', defaultStatus: 400 });
