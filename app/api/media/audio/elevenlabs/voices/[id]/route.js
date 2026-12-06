import { elevenlabsVoiceRoutes } from '@/app/api/media/audio/_voiceRoutes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = elevenlabsVoiceRoutes.getOne;
export const DELETE = elevenlabsVoiceRoutes.deleteOne;
