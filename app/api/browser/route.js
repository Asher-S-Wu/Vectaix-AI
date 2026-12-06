import { browserStatus, closeBrowser } from '@/lib/server/browser/service';
import { wb } from '@/app/api/_helpers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = wb(async (userId) => Response.json(browserStatus(userId)));
export const DELETE = wb(async (userId, req) => {
  await closeBrowser(userId, { revoke: new URL(req.url).searchParams.get('revoke') === 'true' });
  return Response.json({ closed: true });
});
