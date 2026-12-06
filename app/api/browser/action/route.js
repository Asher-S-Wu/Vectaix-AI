import { readBody } from '@/lib/server/workbench/apiHelpers';
import { browserAction, browserStatus } from '@/lib/server/browser/service';
import UserSettings from '@/models/UserSettings';
import { httpError, wb } from '@/app/api/_helpers';

export const runtime = 'nodejs';
export const POST = wb(async (userId, req) => {
  const settings = await UserSettings.findOne({ userId }).lean();
  if (settings?.permissions?.browser !== true) throw httpError('请先开启浏览器权限', 403);
  if (browserStatus(userId).busy) throw httpError('浏览器正忙，请稍后打开', 409);
  return Response.json(await browserAction({ userId, action: await readBody(req), manual: true }));
});
