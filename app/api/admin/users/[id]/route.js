import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import dbConnect from '@/lib/db';
import { isAdminEmail } from '@/lib/admin';
import User from '@/models/User';
import { deleteAllAuthSessionsForUser } from '@/lib/auth';
import { deleteUserAndData } from '@/lib/server/users/deleteUser';
import { UserOperationLeaseError } from '@/lib/media/server/userOperationLeases';
import { apiRoute, httpError, readJson, requireAdminUser } from '@/app/api/_helpers';

export const dynamic = 'force-dynamic';

async function loadTarget(req, context, lean = false) {
  const admin = await requireAdminUser(req);
  const { id } = await context.params;
  if (!mongoose.isValidObjectId(id)) throw httpError('无效的用户 ID');
  return { admin, id, load: async () => { await dbConnect(); const u = lean ? await User.findById(id).select('email').lean() : await User.findOne({ _id: id }); if (!u) throw httpError('用户不存在', 404); return u; } };
}

export const PATCH = apiRoute(async (req, context) => {
  const { load } = await loadTarget(req, context);
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  if (parsed.body?.action !== 'reset-password') throw httpError('不支持的操作');
  const user = await load();
  if (isAdminEmail(user.email)) throw httpError('不能重置其他超级管理员的密码', 403);
  const newPassword = crypto.randomBytes(9).toString('base64url').slice(0, 12);
  user.password = await bcrypt.hash(newPassword, 10);
  await user.save();
  await deleteAllAuthSessionsForUser(user._id);
  return Response.json({ success: true, newPassword });
});

export const DELETE = apiRoute(async (req, context) => {
  const { admin, id, load } = await loadTarget(req, context, true);
  if (admin.userId === id) throw httpError('不能删除自己的账号');
  const user = await load();
  if (isAdminEmail(user.email)) throw httpError('不能删除其他超级管理员账号', 403);
  try { await deleteUserAndData(id); return Response.json({ success: true }); }
  catch (error) {
    console.error('[AdminUserDelete] 删除用户失败', { errorType: error?.name, code: error?.code });
    const known = error instanceof UserOperationLeaseError;
    return Response.json({ error: known ? error.message : '删除用户失败，账号已保持删除中状态，请稍后重试', ...(known ? { code: error.code, reconciliation: error.reconciliation } : {}) }, { status: known ? error.statusCode : 500 });
  }
});
