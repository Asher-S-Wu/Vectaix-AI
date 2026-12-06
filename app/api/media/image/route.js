import { generateImage } from '@/lib/media/server/operations/image';
import { parseJsonRequest } from '@/lib/server/api/routeHelpers';
import { mediaPost } from '@/app/api/_helpers';

export const POST = mediaPost('图片生成失败', async (userId, request) => {
  const parsed = await parseJsonRequest(request, '请求内容格式错误', 262144);
  if (!parsed.ok) return parsed.response;
  const { data, status } = await generateImage({ userId, body: parsed.body, signal: request.signal });
  return Response.json(data, { status });
});
