import 'next/dist/server/node-environment.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import { NextRequest } from 'next/server.js';
import { getMiddlewareMatchers } from 'next/dist/build/analysis/get-page-static-info.js';
import { getMiddlewareRouteMatcher } from 'next/dist/shared/lib/router/utils/middleware-route-matcher.js';
import { setupTestDb } from './helpers/db.mjs';
import { proxy, config } from '../proxy.js';
import { encryptSecret, decryptSecret } from '../lib/server/security/secrets.mjs';
import { assertPublicUrl } from '../lib/server/security/publicUrl.mjs';
import { remotePath, parseMcpImport } from '../lib/server/integrations/policy.mjs';
import { rcloneRelease, verifyRcloneArchive } from '../lib/server/integrations/rclone.mjs';

await setupTestDb();
const { consumeChallenge } = await import('../lib/server/auth/passkeys.js');
const { default: Challenge } = await import('../models/AuthChallenge.js');
const matches = getMiddlewareRouteMatcher(getMiddlewareMatchers(config.matcher, {}));

test('代理拦截伪造 Server Action、保护页面 CSP、跳过静态资源与放行正常 API', async () => {
  for (const p of ['/', '/settings', '/api', '/apiary', '/icon-test', '/apple-icon-test', '/favicon.ico-test', '/manifest.webmanifest-test']) {
    const body = new FormData(); body.set('$ACTION_ID_x', '');
    const req = new NextRequest(`https://app.test${p}`, { method: 'POST', body }), res = proxy(req);
    assert.deepEqual([matches(p, req, {}), res.status, res.headers.get('allow'), res.headers.get('x-middleware-next')], [true, 405, 'GET, HEAD', null], p);
  }
  for (const p of ['/', '/api', '/api/health', '/api/does-not-exist', '/apiary']) {
    for (const id of ['1', 'action', 'x', '0', 'a'.repeat(42)]) {
      const req = new NextRequest(`https://app.test${p}`, { method: 'POST', headers: { 'next-action': id }, body: '[]' }), res = proxy(req);
      assert.deepEqual([matches(p, req, {}), res.status, res.headers.get('x-middleware-next')], [true, 404, null], p);
    }
  }
  const login = new NextRequest('https://app.test/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'member@example.test', password: 'test-password' }) });
  assert.deepEqual([matches('/api/auth/login', login, {}), proxy(login).headers.get('x-middleware-next'), (await login.json()).email], [true, '1', 'member@example.test']);
  const form = new FormData(); form.set('file', new File(['test upload'], 'sample.txt', { type: 'text/plain' }));
  const upload = new NextRequest('https://app.test/api/upload', { method: 'POST', body: form }), upRes = proxy(upload);
  assert.deepEqual([upRes.headers.get('x-middleware-next'), upRes.headers.get('x-middleware-override-headers'), upRes.headers.get('content-security-policy'), await (await upload.formData()).get('file').text()], ['1', null, null, 'test upload']);
  for (const method of ['GET', 'HEAD']) {
    const res = proxy(new NextRequest('https://app.test/settings', { method })), nonce = res.headers.get('x-middleware-request-x-csp-nonce');
    assert.ok(res.headers.get('x-middleware-next') === '1' && nonce && res.headers.get('content-security-policy').includes(`'nonce-${nonce}'`) && res.headers.get('permissions-policy').includes('microphone=(self)'));
  }
  for (const p of ['/_next/static/chunk.js', '/_next/image', '/icon', '/apple-icon', '/favicon.ico', '/manifest.webmanifest']) assert.equal(matches(p, new NextRequest(`https://app.test${p}`), {}), false, p);
});

test('加密密钥绑定、公网 URL 拦截、远端路径/MCP/rclone 校验及通行密钥挑战防重放', async () => {
  const enc = encryptSecret({ token: 'private-key' }, 'connection:user-a:1');
  assert.ok(!JSON.stringify(enc).includes('private-key'));
  assert.deepEqual(decryptSecret(enc, 'connection:user-a:1'), { token: 'private-key' });
  assert.throws(() => decryptSecret(enc, 'connection:user-b:1'));
  assert.throws(() => decryptSecret({ ...enc, tag: Buffer.alloc(16).toString('base64') }, 'connection:user-a:1'));
  const prevKey = process.env.APP_SECRETS_KEY; delete process.env.APP_SECRETS_KEY;
  try { assert.throws(() => encryptSecret('secret', 'user'), /APP_SECRETS_KEY/); } finally { process.env.APP_SECRETS_KEY = prevKey; }

  for (const u of ['https://127.0.0.1', 'http://2130706433', 'https://[::1]', 'https://[::ffff:127.0.0.1]', 'https://10.0.0.1', 'https://169.254.169.254/latest', 'https://user:pass@example.com', 'file:///etc/passwd']) await assert.rejects(assertPublicUrl(u));
  assert.equal((await assertPublicUrl('https://1.1.1.1/dns-query')).hostname, '1.1.1.1');

  for (const p of ['../private', 'x/../../private', 's3:bucket', '/absolute', 'x\\y', 'x\n--flag']) assert.throws(() => remotePath(p));
  assert.equal(remotePath('reports/2026.csv'), 'reports/2026.csv');
  const mcp = parseMcpImport({ mcpServers: { reports: { url: 'https://example.com/mcp', headers: { Authorization: 'Bearer abc' } } } });
  assert.deepEqual([mcp.length, mcp[0].name, mcp[0].credentials.apiKey], [1, 'reports', 'abc']);
  assert.throws(() => parseMcpImport({ mcpServers: { local: { command: 'node', args: ['server.js'] } } }));
  assert.throws(() => parseMcpImport({ mcpServers: { old: { url: 'https://example.com', transport: 'sse' } } }));

  const linux = rcloneRelease('linux', 'x64');
  assert.equal(linux.url, 'https://downloads.rclone.org/v1.74.3/rclone-v1.74.3-linux-amd64.zip');
  assert.match(linux.sha256, /^[a-f0-9]{64}$/);
  assert.throws(() => rcloneRelease('freebsd', 'arm'));
  assert.throws(() => verifyRcloneArchive(Buffer.from('tampered'), linux), /校验/);

  const userId = new mongoose.Types.ObjectId(), sessionId = new mongoose.Types.ObjectId();
  const item = await Challenge.create({ userId, sessionId, purpose: 'registration', challenge: 'nonce', expiresAt: new Date(Date.now() + 60000) });
  await assert.rejects(consumeChallenge(String(item._id), 'registration', { userId: String(userId), sessionId: String(new mongoose.Types.ObjectId()) }));
  assert.equal((await consumeChallenge(String(item._id), 'registration', { userId: String(userId), sessionId: String(sessionId) })).challenge, 'nonce');
  await assert.rejects(consumeChallenge(String(item._id), 'registration', { userId: String(userId), sessionId: String(sessionId) }));
  const expired = await Challenge.create({ purpose: 'authentication', challenge: 'old', expiresAt: new Date(0) });
  await assert.rejects(consumeChallenge(String(expired._id), 'authentication'));
});
