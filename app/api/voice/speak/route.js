import { parseJsonRequest } from '@/lib/server/api/routeHelpers';
import { rateLimit } from '@/lib/rateLimit';
import { generateDeepSeekSpeech } from '@/lib/server/deepseek/voice';
import { apiRoute, jsonError, requireAuth } from '@/app/api/_helpers';

export const runtime = 'nodejs';

export const POST = apiRoute(async (request) => {
  const { payload } = await requireAuth(request, { select: '_id email', message: '请先登录' });
  if (!rateLimit(`voice-speak:${payload.userId}`, { limit: 10, windowMs: 60000 }).success) return jsonError('朗读请求过于频繁', 429);
  const parsed = await parseJsonRequest(request, '朗读请求格式无效', 131072);
  if (!parsed.ok) return parsed.response;
  const result = await generateDeepSeekSpeech({ userId: payload.userId, body: { text: parsed.body.text }, signal: request.signal });
  return Response.json(result.data, { status: result.status, headers: { 'Cache-Control': 'no-store' } });
}, { fallback: '朗读失败，请检查配音服务设置', includeStatusCode: true });
