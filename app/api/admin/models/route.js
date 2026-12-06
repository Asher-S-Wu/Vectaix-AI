import { localizedRoute } from '@/lib/server/localizedRoute';
import { requireAdmin } from '@/lib/admin';
import { forbiddenResponse, parseJsonRequest } from '@/lib/server/api/routeHelpers';
import { getAdminModelSettings, saveAdminModelSettings } from '@/lib/server/models/service';
import { modelApiError } from '@/lib/server/models/api';
import { NO_STORE } from '@/app/api/_helpers';

export const dynamic = 'force-dynamic';
const run = (fn) => localizedRoute(async (req) => {
  try { const admin = await requireAdmin(req); return admin ? await fn(req, admin) : forbiddenResponse(); }
  catch (error) { return modelApiError(error); }
});

export const GET = run(async () => Response.json(await getAdminModelSettings(), { headers: NO_STORE }));
export const PUT = run(async (req, admin) => {
  const parsed = await parseJsonRequest(req, '模型设置格式无效', 32768);
  return parsed.ok ? Response.json(await saveAdminModelSettings(parsed.body, admin.userId), { headers: NO_STORE }) : parsed.response;
});
