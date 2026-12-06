import { localizedRoute } from '@/lib/server/localizedRoute';
import { endCurrentAuthSession } from '@/lib/auth';
import { getCurrentUserWithAccess } from '@/lib/admin';

export const GET = localizedRoute(async (req) => {
  const user = await getCurrentUserWithAccess(req);
  return Response.json({ user: user ? { id: user.userId, email: user.email, isAdmin: user.isAdmin } : null });
});
export const DELETE = localizedRoute(async () => { await endCurrentAuthSession(); return Response.json({ success: true }); });
