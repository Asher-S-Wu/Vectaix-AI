import { readMultipart } from '@/lib/server/files/uploads';
import { rateLimit } from '@/lib/rateLimit';
import { normalizeRecording } from '@/lib/server/deepseek/recording';
import { recognizeDeepSeekSpeech } from '@/lib/server/deepseek/voice';
import { apiRoute, jsonError, requireAuth } from '@/app/api/_helpers';

export const runtime = 'nodejs';

export const POST = apiRoute(async (request) => {
  const { payload } = await requireAuth(request, { select: '_id email', message: '请先登录' });
  if (!rateLimit(`voice-input:${payload.userId}`, { limit: 10, windowMs: 60000 }).success) return jsonError('语音输入请求过于频繁', 429);
  const form = await readMultipart(request, 8 * 1024 * 1024 + 65536);
  const file = await normalizeRecording(form.get('file'), request.signal);
  return Response.json(await recognizeDeepSeekSpeech({ file, signal: request.signal }), { headers: { 'Cache-Control': 'no-store' } });
}, { fallback: '语音识别失败，请稍后再试', includeStatusCode: true });
