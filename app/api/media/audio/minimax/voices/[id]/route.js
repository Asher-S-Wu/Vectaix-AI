import { minimaxVoiceRoutes } from '@/app/api/media/audio/_voiceRoutes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = minimaxVoiceRoutes.getOne;
export const DELETE = minimaxVoiceRoutes.deleteOne;
