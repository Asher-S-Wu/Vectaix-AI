import { localizedRoute } from '@/lib/server/localizedRoute';
import { requireUserRecord, unauthorizedResponse } from '@/lib/server/api/routeHelpers';
import { readMultipart } from '@/lib/server/files/uploads';
import { rateLimit } from '@/lib/rateLimit';
import { normalizeRecording } from '@/lib/server/deepseek/recording';
import { recognizeDeepSeekSpeech } from '@/lib/server/deepseek/voice';
export const runtime = 'nodejs';
async function POSTHandler(request) {
  try {
    const auth = await requireUserRecord({ request });
    if (!auth) return unauthorizedResponse('请先登录');
    const userId = String(auth.payload.userId);
    if (!rateLimit(`voice-input:${userId}`, { limit: 10, windowMs: 60000 }).success) return Response.json({ error: '语音输入请求过于频繁' }, { status: 429 });
    const form = await readMultipart(request, 8 * 1024 * 1024 + 65536);
    const file = await normalizeRecording(form.get('file'), request.signal);
    const data = await recognizeDeepSeekSpeech({ userId, file, clientOperationId: request.headers.get('x-credit-operation-id'), signal: request.signal });
    return Response.json(data, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return Response.json({ error: error.publicMessage || error.statusCode || error.status ? error.message : '语音识别失败，请稍后再试' }, { status: error.status || error.statusCode || 500 }); }
}
export const POST = localizedRoute(POSTHandler);
