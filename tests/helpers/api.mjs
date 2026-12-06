import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

globalThis.AsyncLocalStorage = AsyncLocalStorage;

export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVMcAAAAASUVORK5CYII=', 'base64');

export function makeWav(seconds = 1, { sampleRate = 16000, tone = false } = {}) {
  const frames = Math.round(sampleRate * seconds);
  const dataSize = frames * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + dataSize, 4); buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24); buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(dataSize, 40);
  if (tone) {
    for (let i = 0; i < frames; i++) buf.writeInt16LE(Math.round(10000 * Math.sin(i * 2 * Math.PI * 220 / sampleRate)), 44 + i * 2);
  }
  return buf;
}

export function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

let nextCtx;
async function getNextCtx() {
  if (!nextCtx) {
    const [{ workAsyncStorage }, { workUnitAsyncStorage }, { RequestCookies }] = await Promise.all([
      import('next/dist/server/app-render/work-async-storage.external.js'),
      import('next/dist/server/app-render/work-unit-async-storage.external.js'),
      import('next/dist/server/web/spec-extension/cookies.js'),
    ]);
    nextCtx = { workAsyncStorage, workUnitAsyncStorage, RequestCookies };
  }
  return nextCtx;
}

export async function createSessionUser(email, domain = 'test.local') {
  const [{ default: User }, { default: Session }] = await Promise.all([
    import('../../models/User.js'),
    import('../../models/Session.js'),
  ]);
  const fullEmail = email.includes('@') ? email : `${email}@${domain}`;
  const user = await User.create({ email: fullEmail, password: 'test-only' });
  const token = randomBytes(32).toString('base64url');
  await Session.create({ userId: user._id, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 600000) });
  return { user, userId: String(user._id), token };
}

export async function callRoute(token, handler, reqOrUrl, { params, route = '/api/test', method, body, json } = {}) {
  const { workAsyncStorage, workUnitAsyncStorage, RequestCookies } = await getNextCtx();
  const headers = new Headers(reqOrUrl instanceof Request ? reqOrUrl.headers : {});
  if (token) headers.set('cookie', `token=${token}`);
  if (json !== undefined) headers.set('content-type', 'application/json');
  const req = reqOrUrl instanceof Request
    ? reqOrUrl
    : new Request(reqOrUrl, { method, headers, body: json !== undefined ? JSON.stringify(json) : body });
  return workAsyncStorage.run({ route }, () => workUnitAsyncStorage.run(
    { type: 'request', phase: 'render', cookies: new RequestCookies(headers) },
    () => (params !== undefined ? handler(req, { params: Promise.resolve(params) }) : handler(req)),
  ));
}

export function sseResponse(events) {
  return new Response(events.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
}

export async function stopWorkbench() {
  const state = globalThis.__vectaixWorkbench;
  clearInterval(state?.timer);
  for (const entry of state?.running?.values() || []) entry.controller.abort(new Error('测试结束'));
  for (let i = 0; state?.running?.size && i < 150; i++) await delay(20);
  delete globalThis.__vectaixWorkbench;
}
