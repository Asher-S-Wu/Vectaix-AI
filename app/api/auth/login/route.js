import bcrypt from 'bcryptjs';
import dbConnect from '@/lib/db';
import User from '@/models/User';
import { startAuthSession } from '@/lib/auth';
import { normalizeEmail } from '@/lib/server/auth/validation';
import { apiRoute, checkRateLimit, httpError, readJson, serializeAuthUser } from '@/app/api/_helpers';

export const POST = apiRoute(async (req) => {
  const limited = checkRateLimit(req, 'login', { limit: 5, windowMs: 60000 }, '登录尝试次数过多，请稍后再试', { remaining: true });
  if (limited) return limited;
  await dbConnect();
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const { email, password } = parsed.body || {};
  if (typeof email !== 'string' || typeof password !== 'string') throw httpError('邮箱和密码格式错误');
  if (!email.trim() || !password) throw httpError('请填写邮箱和密码');
  const user = await User.findOne({ email: normalizeEmail(email) });
  if (!user || !await bcrypt.compare(password, user.password)) throw httpError('邮箱或密码错误', 401);
  await startAuthSession(user._id);
  return Response.json({ success: true, user: serializeAuthUser(user) });
}, { fallback: '登录失败，请稍后再试', logPrefix: '[Auth] Login error:' });
