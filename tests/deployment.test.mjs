import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, request as httpRequest } from 'node:http';
import { Readable } from 'node:stream';
import test from 'node:test';
import NextServerModule from 'next/dist/server/next-server.js';
import { defaultConfig } from 'next/dist/server/config-shared.js';
import { NodeNextRequest, NodeNextResponse } from 'next/dist/server/base-http/node.js';
import { addRequestMeta } from 'next/dist/server/request-meta.js';
import { getCloneableBody } from 'next/dist/server/body-streams.js';
import { setupTestDb } from './helpers/db.mjs';

delete process.env.ADMIN_EMAILS;
await setupTestDb({ storage: true, env: { NEXT_RUNTIME: 'nodejs', DEEPSEEK_API_KEY: 'startup-test-model-key', MICU_OPENAI_IMAGE_API_KEY: 'startup-test-image-key', ELEVENLABS_API_KEY: 'startup-test-audio-key' } });

class RequestAbortTestServer extends NextServerModule.default {
  loadEnvConfig() {} async prepare() {} async ensureMiddleware() {}
  getBuildId() { return 'request-abort-test'; }
  getEnabledDirectories() { return { app: false, pages: false }; }
  getNextFontManifest() { return {}; } getPrefetchHints() { return {}; } getPreviewProps() { return {}; }
  getPagesManifest() { return {}; } getAppPathsManifest() { return {}; }
  getPrerenderManifest() { return { version: 4, routes: {}, dynamicRoutes: {}, notFoundRoutes: [], preview: {} }; }
  getRoutesManifest() { return { dynamicRoutes: [] }; }
  async getMiddleware() { return { match: () => true }; }
}

test('启动与定时任务不请求语音服务、健康检查正常且代理准确区分客户端断连与其他 ECONNRESET', async t => {
  const timers = [], origSetInterval = globalThis.setInterval;
  const errors = t.mock.method(console, 'error', () => {});
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('fetch failed', { cause: Object.assign(new Error('timeout'), { code: 'UND_ERR_CONNECT_TIMEOUT' }) }); });
  t.mock.method(globalThis, 'setInterval', (cb, ms, ...args) => { const timer = origSetInterval(cb, ms, ...args); timers.push({ timer, cb, ms }); return timer; });
  try {
    const { register } = await import('../instrumentation.js');
    await register();
    await Promise.all(timers.filter(i => i.ms === 60 * 1000).map(i => i.cb()));
    assert.deepEqual([fetchMock.mock.callCount(), errors.mock.callCount()], [0, 0]);
    const { GET } = await import('../app/api/health/route.js');
    const health = await GET();
    assert.deepEqual([health.status, (await health.json()).status], [200, 'ok']);
  } finally { timers.forEach(i => clearInterval(i.timer)); }

  const reqStream = new Readable({ read() {} });
  const origDestroy = (e, cb) => cb(e), onError = () => {};
  reqStream._destroy = origDestroy; reqStream.on('error', onError);
  const body = getCloneableBody(reqStream); body.cloneBodyStream().resume();
  reqStream.push('hello'); reqStream.push(null); await body.finalize();
  const chunks = []; for await (const c of reqStream) chunks.push(c);
  assert.ok(reqStream.listeners('error').includes(onError) && reqStream._destroy === origDestroy && Buffer.concat(chunks).toString() === 'hello');
  assert.doesNotThrow(() => reqStream.emit('error', Object.assign(new Error('aborted'), { code: 'ECONNRESET' })));

  const next = new RequestAbortTestServer({ dir: import.meta.dirname, conf: { ...defaultConfig, experimental: { ...defaultConfig.experimental, instantInsights: { validationLevel: 'warning' } } }, dev: false, minimalMode: true });
  const renderError = t.mock.method(next, 'renderError', async () => {});
  try {
    for (const unrelated of [null, Object.assign(new Error('upstream reset'), { code: 'ECONNRESET' })]) {
      errors.mock.resetCalls(); renderError.mock.resetCalls();
      const started = Promise.withResolvers(), handled = Promise.withResolvers();
      next.runMiddleware = async ({ request }) => {
        const b = getCloneableBody(request.originalRequest); b.cloneBodyStream().resume(); started.resolve();
        try { await b.finalize(); } catch (err) { throw unrelated || err; }
      };
      const server = createServer((req, res) => {
        const nr = new NodeNextRequest(req);
        addRequestMeta(nr, 'middlewareInvoke', true); addRequestMeta(nr, 'initURL', 'http://localhost/');
        next.handleCatchallMiddlewareRequest(nr, new NodeNextResponse(res), { pathname: '/' }).then(handled.resolve, handled.reject);
      });
      server.listen(0, '127.0.0.1'); await once(server, 'listening');
      const client = httpRequest({ host: '127.0.0.1', port: server.address().port, method: 'POST', headers: { 'Content-Length': 100 } });
      client.on('error', () => {});
      try {
        client.write('partial'); await started.promise; client.destroy();
        assert.deepEqual([await handled.promise, errors.mock.callCount(), renderError.mock.callCount()], [true, unrelated ? 1 : 0, unrelated ? 1 : 0]);
        if (unrelated) assert.equal(errors.mock.calls[0].arguments[0], unrelated);
      } finally { client.destroy(); server.closeAllConnections(); await new Promise((r, rej) => server.close(e => e ? rej(e) : r())); }
    }
    errors.mock.resetCalls(); renderError.mock.resetCalls();
    const err = Object.assign(new Error('upstream reset'), { code: 'ECONNRESET' });
    next.runMiddleware = async () => { throw err; };
    const req = { url: '/', originalRequest: { aborted: false, errored: err } }, res = {};
    addRequestMeta(req, 'middlewareInvoke', true); addRequestMeta(req, 'initURL', 'http://localhost/');
    assert.deepEqual([await next.handleCatchallMiddlewareRequest(req, res, { pathname: '/' }), res.statusCode, errors.mock.calls[0].arguments[0], renderError.mock.callCount()], [true, 500, err, 1]);
  } finally { await next.close(); }
});
