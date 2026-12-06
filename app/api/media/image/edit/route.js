import { readMultipart } from '@/lib/server/files/uploads';
import { editImage } from '@/lib/media/server/operations/imageEdit';
import { mediaPost } from '@/app/api/_helpers';

export const POST = mediaPost('图片编辑失败', async (userId, request) => {
  const form = await readMultipart(request, 9 * 1024 * 1024);
  const body = { count: form.has('count') ? Number(form.get('count')) : 1, model: form.get('model'), prompt: form.get('prompt'), size: form.get('size'), ...(form.has('quality') ? { quality: form.get('quality') } : {}), images: form.getAll('images') };
  const { data, status } = await editImage({ userId, body, signal: request.signal });
  return Response.json(data, { status });
});
