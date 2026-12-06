import { localizedRoute } from '@/lib/server/localizedRoute';
import mongoose from 'mongoose';
import dbConnect from '@/lib/db';
import { ensureStorageReady } from '@/lib/server/storage/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const probe = async (name, fn) => { try { await fn(); return 'ok'; } catch (e) { console.error(`[Health] ${name}:`, e); return 'error'; } };

export const GET = localizedRoute(async () => {
  const checks = { database: await probe('database', async () => { await dbConnect(); await mongoose.connection.db.admin().ping(); }), storage: await probe('storage', ensureStorageReady) };
  const ok = checks.database === 'ok' && checks.storage === 'ok';
  return Response.json({ status: ok ? 'ok' : 'unhealthy', checks }, { status: ok ? 200 : 503 });
});
