import { getMediaSettings } from '@/lib/server/media/settings';
import { apiRoute, requireAuth } from '@/app/api/_helpers';

export const dynamic = 'force-dynamic';

export const GET = apiRoute(async (request) => {
  await requireAuth(request, { select: '_id email', message: '请先登录' });
  const { image, audio, minimaxAudio } = await getMediaSettings();
  const ok = (s) => Boolean(s.enabled && s.hasApiKey);
  return Response.json({ image: ok(image), elevenlabs: ok(audio), minimax: ok(minimaxAudio) }, { headers: { 'Cache-Control': 'no-store' } });
});
