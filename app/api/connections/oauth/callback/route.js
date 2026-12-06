import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import dbConnect from '@/lib/db';
import UserConnection from '@/models/UserConnection';
import User from '@/models/User';
import Session from '@/models/Session';
import { getRequestLocale } from '@/lib/server/i18n';
import { localeTag, translate } from '@/lib/shared/i18n.mjs';
import { finishOAuth } from '@/lib/server/integrations/mcp';
import { assertExternalToolsEnabled } from '@/lib/server/integrations/connections';
import { apiRoute, httpError } from '@/app/api/_helpers';

export const runtime = 'nodejs';
const EXPIRED = '授权请求已失效';

export const GET = apiRoute(async (req) => {
  const { searchParams } = new URL(req.url);
  const [state, code] = [searchParams.get('state'), searchParams.get('code')];
  if (!state || !/^[a-f0-9]{64}$/.test(state) || !code || code.length > 4096) throw httpError('授权未完成');
  const jar = await cookies();
  const cookieName = `mcp_oauth_${state}`;
  const nonce = jar.get(cookieName)?.value;
  if (!nonce || !/^[a-f0-9]{64}$/.test(nonce)) throw httpError(EXPIRED);
  await dbConnect();
  const pending = { 'oauthPending.state': state, 'oauthPending.nonceHash': crypto.createHash('sha256').update(nonce).digest('hex'), 'oauthPending.expiresAt': { $gt: new Date() } };
  const conn = await UserConnection.findOne(pending).select('+oauthPending').lean();
  if (!conn) throw httpError(EXPIRED);
  const [session, user] = await Promise.all([
    Session.exists({ _id: conn.oauthPending.sessionId, userId: conn.userId, expiresAt: { $gt: new Date() } }),
    User.exists({ _id: conn.userId, deletionInProgress: { $ne: true } }),
  ]);
  if (!session || !user) throw httpError(EXPIRED);
  await assertExternalToolsEnabled(conn.userId);
  const claimed = await UserConnection.findOneAndUpdate({ _id: conn._id, userId: conn.userId, ...pending }, { $unset: { oauthPending: 1 } }, { new: false }).select('+secret').lean();
  if (!claimed) throw httpError(EXPIRED);
  jar.set(cookieName, '', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 0, path: '/api/connections/oauth/callback' });
  await finishOAuth(claimed, code);
  const locale = getRequestLocale(req);
  const title = translate(locale, '授权完成', 'Connected');
  const message = translate(locale, '授权已完成，可以关闭此页面，回到连接设置测试连接。', 'Authorization is complete. Close this page and return to Settings to test the connection.');
  return new Response(`<!doctype html><html lang="${localeTag(locale)}"><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>${title}</title><body style="font-family:system-ui;padding:48px">${message}</body></html>`, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" } });
}, { fallback: '授权未完成，请回到设置重新发起授权', defaultStatus: 400 });
