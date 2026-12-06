import { localizedRoute } from '@/lib/server/localizedRoute';
import { getCurrentUserWithAccess } from '@/lib/admin';
import { getMediaSettings, saveMediaSettings } from '@/lib/server/media/settings';
import { readBody } from '@/lib/server/workbench/apiHelpers';
import { jsonError, NO_STORE } from '@/app/api/_helpers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const handle = (write) => localizedRoute(async (request) => {
  try {
    const user = await getCurrentUserWithAccess(request);
    if (!user) return jsonError('请先登录', 401);
    if (!user.isAdmin) return jsonError('需要管理员权限', 403);
    const config = write ? await saveMediaSettings(await readBody(request)) : await getMediaSettings();
    return Response.json({ config }, { headers: NO_STORE });
  } catch (error) { return jsonError(error.status ? error.message : '媒体配置保存失败，请检查服务设置', error.status || 500); }
});
export const GET = handle(false);
export const PUT = handle(true);
