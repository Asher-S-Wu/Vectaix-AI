import { invalidJsonResponse, parseJsonRequest } from '@/lib/server/api/routeHelpers';
import { addUserPrompt, deleteUserPrompt, getUserSettings, updateUserProfileSettings, updateUserPrompt } from '@/lib/server/settings/service';
import { apiRoute, jsonError, requireAuth } from '@/app/api/_helpers';

const mutate = (action, fallback, checkNotFound = false) => apiRoute(async (req) => {
  const { payload: user } = await requireAuth(req);
  const parsed = await parseJsonRequest(req);
  if (!parsed.ok) return invalidJsonResponse();
  try { return Response.json({ settings: await action(user.userId, parsed.body || {}) }); }
  catch (error) {
    const status = checkNotFound && (error?.message === 'Settings not found' || error?.message === 'Prompt not found') ? 404 : 400;
    return jsonError(error?.message || fallback, status);
  }
});

export const GET = apiRoute(async (req) => Response.json({ settings: await getUserSettings((await requireAuth(req)).payload.userId) }));
export const POST = mutate(addUserPrompt, '保存失败');
export const DELETE = mutate((userId, body) => deleteUserPrompt(userId, body.promptId), '删除失败', true);
export const PUT = mutate(updateUserProfileSettings, '更新失败');
export const PATCH = mutate(updateUserPrompt, '更新失败', true);
