import { getAdminSandboxSettings, getSandboxConnection, saveAdminSandboxSettings, sandboxError } from '@/lib/server/sandbox/settings';
import { testSandboxConnection } from '@/lib/server/sandbox/runtime';
import { parseJsonRequest } from '@/lib/server/api/routeHelpers';
import { apiRoute, NO_STORE, requireAdminUser } from '@/app/api/_helpers';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const opts = { fallback: '沙盒操作失败，请检查服务配置后重试', headers: NO_STORE };

export const GET = apiRoute(async (req) => { await requireAdminUser(req); return Response.json(await getAdminSandboxSettings(), { headers: NO_STORE }); }, opts);
export const PUT = apiRoute(async (req) => {
  const admin = await requireAdminUser(req);
  const parsed = await parseJsonRequest(req, '沙盒设置格式无效', 16384);
  return parsed.ok ? Response.json(await saveAdminSandboxSettings(parsed.body, admin.userId), { headers: NO_STORE }) : parsed.response;
}, opts);
export const POST = apiRoute(async (req) => {
  await requireAdminUser(req);
  const conn = await getSandboxConnection();
  if (!conn) throw sandboxError('请先保存并启用云端沙盒');
  return Response.json(await testSandboxConnection(conn), { headers: NO_STORE });
}, opts);
