import bcrypt from 'bcryptjs';
import { replaceAuthSessionsForUser } from '@/lib/auth';
import { validatePassword } from '@/lib/server/auth/validation';
import { apiRoute, httpError, readAuthedUserWithBody } from '@/app/api/_helpers';

export const POST = apiRoute(async (req) => {
  const { body, response, loadUser } = await readAuthedUserWithBody(req);
  if (response) return response;
  const { oldPassword, newPassword, confirmNewPassword } = body;
  if (!oldPassword || !newPassword || !confirmNewPassword) throw httpError('请填写所有密码字段');
  if (newPassword !== confirmNewPassword) throw httpError('两次输入的新密码不一致');
  const userDoc = await loadUser();
  if (!await bcrypt.compare(oldPassword, userDoc.password)) throw httpError('当前密码错误');
  const check = validatePassword(newPassword);
  if (!check.valid) throw httpError(check.message);
  userDoc.password = await bcrypt.hash(newPassword, 10);
  await userDoc.save();
  await replaceAuthSessionsForUser(userDoc._id);
  return Response.json({ success: true });
}, { fallback: '修改密码失败，请稍后再试', logPrefix: '[Auth] Change password error:' });
