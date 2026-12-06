import bcrypt from 'bcryptjs';
import { isAdminEmail } from '@/lib/admin';
import User from '@/models/User';
import { isValidEmail, normalizeEmail } from '@/lib/server/auth/validation';
import { apiRoute, httpError, readAuthedUserWithBody, serializeAuthUser } from '@/app/api/_helpers';

export const POST = apiRoute(async (req) => {
  const { body, response, loadUser } = await readAuthedUserWithBody(req);
  if (response) return response;
  const { newEmail, password } = body;
  if (!newEmail || typeof newEmail !== 'string') throw httpError('请输入新邮箱');
  if (!password || typeof password !== 'string') throw httpError('请输入当前密码');
  const normalizedEmail = normalizeEmail(newEmail);
  if (!isValidEmail(normalizedEmail)) throw httpError('请输入有效的邮箱地址');
  if (isAdminEmail(normalizedEmail)) throw httpError('该邮箱为系统保留的管理员邮箱，不能设置为账号邮箱', 403);
  const userDoc = await loadUser();
  if (isAdminEmail(userDoc.email)) throw httpError('超级管理员邮箱由部署配置统一管理，不能在站内修改', 403);
  if (normalizedEmail === userDoc.email) throw httpError('新邮箱与当前邮箱相同');
  if (!await bcrypt.compare(password, userDoc.password)) throw httpError('密码错误');
  if (await User.findOne({ email: normalizedEmail })) throw httpError('该邮箱已被其他用户使用');
  userDoc.email = normalizedEmail;
  await userDoc.save();
  return Response.json({ success: true, user: serializeAuthUser(userDoc) });
}, { fallback: '修改邮箱失败', logPrefix: '[Auth] Change email error:' });
