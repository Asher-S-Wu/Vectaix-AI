import bcrypt from 'bcryptjs';
import dbConnect from '@/lib/db';
import { isAdminEmail } from '@/lib/admin';
import User from '@/models/User';
import { startAuthSession } from '@/lib/auth';
import { isValidEmail, normalizeEmail, validatePassword } from '@/lib/server/auth/validation';
import { apiRoute, checkRateLimit, httpError, readJson, serializeAuthUser } from '@/app/api/_helpers';

export const POST = apiRoute(async (req) => {
  const limited = checkRateLimit(req, 'register', { limit: 10, windowMs: 60000 }, '注册尝试次数过多，请稍后再试');
  if (limited) return limited;
  await dbConnect();
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const { email, password, confirmPassword } = parsed.body || {};
  if (typeof email !== 'string' || typeof password !== 'string' || typeof confirmPassword !== 'string') throw httpError('邮箱或密码格式错误');
  if (!email || !password || !confirmPassword) throw httpError('请填写所有必填字段');
  const normalizedEmail = normalizeEmail(email);
  if (!isValidEmail(normalizedEmail)) throw httpError('请输入有效的邮箱地址');
  if (isAdminEmail(normalizedEmail)) throw httpError('该邮箱为系统保留的管理员邮箱，不能公开注册', 403);
  const check = validatePassword(password);
  if (!check.valid) throw httpError(check.message);
  if (password !== confirmPassword) throw httpError('两次输入的密码不一致');
  if (await User.findOne({ email: normalizedEmail })) throw httpError('该邮箱已注册');
  const user = await User.create({ email: normalizedEmail, password: await bcrypt.hash(password, 10) });
  await startAuthSession(user._id);
  return Response.json({ success: true, user: serializeAuthUser(user) });
}, { fallback: '注册失败，请稍后再试', logPrefix: '[Auth] Register error:' });
