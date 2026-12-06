import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { access } from 'node:fs/promises';
import { createServer } from 'node:http';
import test from 'node:test';
import timers from 'node:timers/promises';
import mongoose from 'mongoose';
import undici from 'undici';
import { setupTestDb, seedMediaSettings } from '../helpers/db.mjs';
import { PNG, deferred, createSessionUser, callRoute } from '../helpers/api.mjs';
import * as imageModels from '../../lib/media/shared/models.js';

await setupTestDb({ storage: true, media: { imageKey: 'test-image-key' }, fakeTimers: true, env: { MICU_OPENAI_IMAGE_API_KEY: 'test-image-key', ADMIN_EMAILS: 'image-chat@example.test' } });
const { default: MediaSettings } = await import('../../models/MediaSettings.js');
const { default: User } = await import('../../models/User.js');
const { default: StoredFile } = await import('../../models/StoredFile.js');
const { default: Task } = await import('../../models/WorkbenchTask.js');
const { default: TaskEvent } = await import('../../models/WorkbenchTaskEvent.js');
const { default: Conversation } = await import('../../models/Conversation.js');
const modelRoutes = await import('../../lib/modelRoutes.js');
const { requestMicuImage, generateAndStoreMicuImageFile } = await import('../../lib/media/server/micuImage.js');
const { generateImage } = await import('../../lib/media/server/operations/image.js');
const { editImage } = await import('../../lib/media/server/operations/imageEdit.js');
const { getAgentMediaSettings, getMediaSettings, saveMediaSettings, clearSharedVoice } = await import('../../lib/server/media/settings.js');
const { registerMediaTools } = await import('../../lib/server/workbench/mediaTools.js');
const { createStoredFile, getStoredFileAbsolutePath, readStoredFileBuffer } = await import('../../lib/server/storage/service.js');
const { safeConversation, safeMediaSettings } = await import('../../lib/server/backups/snapshot.mjs');
const { POST: chatMediaPOST } = await import('../../app/api/chat/media/route.js');
const historyRoute = await import('../../app/api/media/image/history/route.js');
const deletionRoute = await import('../../app/api/media/image/history/[id]/route.js');

const SUNBURST = 'gpt-image-2.5-sunburst', FLARE = 'gpt-image-2.5-flare', MB = 1024 * 1024;
const PARAMS = { model: SUNBURST, prompt: '一只猫', size: '1024x1024', quality: 'low' };
const OPTS = { model: SUNBURST, size: '2048x1152', quality: 'max' };
const okImg = (extra = {}) => Response.json({ data: [{ b64_json: PNG.toString('base64') }], ...extra });
const makeRefs = (n, p = 'source') => Array.from({ length: n }, (_, i) => new File([PNG], `${p}-${i}.png`, { type: 'image/png' }));
const rejectOnAbort = s => new Promise((_, rej) => s.addEventListener('abort', () => rej(s.reason), { once: true }));
const { userId, token: chatToken } = await createSessionUser('image-chat@example.test');
const callChat = body => callRoute(chatToken, chatMediaPOST, 'http://test/api/chat/media', { method: 'POST', json: body, route: '/api/chat/media' });

test.beforeEach(() => seedMediaSettings({ imageKey: 'test-image-key' }));

test('Image 2.5 参数、模式、尺寸、画质、数量与参考图元数据校验', () => {
  const def = imageModels.getImageModelConfig(imageModels.IMAGE_MODEL);
  assert.deepEqual(imageModels.validateImageOptions({ model: def.id, size: def.defaultSize }), { model: SUNBURST, size: '1024x1024', quality: 'low', count: 1 });
  const opt = imageModels.getImageModelOption(SUNBURST);
  assert.deepEqual([opt === imageModels.getImageModelOption(FLARE), opt.modes, imageModels.IMAGE_MODEL_OPTIONS], [true, [{ id: SUNBURST, label: '质量' }, { id: FLARE, label: '速度' }], [opt]]);
  assert.throws(() => imageModels.getImageModelOption('unknown'), e => e.status === 400);
  assert.throws(() => imageModels.getImageModelConfig('unknown'), e => e.status === 400);
  const sizes = ['auto', '1024x1024', '1280x720', '720x1280', '1024x1536', '1536x1024', '1152x864', '864x1152', '1344x576', '2048x2048', '2048x1152', '1152x2048', '3840x2160', '2160x3840'];
  const ref = (size = 1024, name = 'reference.png', type = 'image/png') => ({ name, type, size });
  for (const m of [SUNBURST, FLARE]) {
    for (const size of sizes) assert.deepEqual(imageModels.validateImageOptions({ model: m, size, quality: 'low' }), { model: m, size, quality: 'low', count: 1 });
    for (const q of [undefined, 'auto', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']) {
      const inp = { model: m, size: '1024x1024', quality: q };
      assert.deepEqual(imageModels.validateImageOptions(inp), { model: m, size: '1024x1024', quality: 'low', count: 1 });
      assert.equal(inp.quality, q);
    }
    assert.doesNotThrow(() => imageModels.validateImageReferences(m, []));
    assert.doesNotThrow(() => imageModels.validateImageReferences(m, [ref()], { requireImages: true }));
    assert.doesNotThrow(() => imageModels.validateImageReferences(m, Array.from({ length: 10 }, () => ref())));
    assert.doesNotThrow(() => imageModels.validateImageReferences(m, [ref(4 * MB), ref(4 * MB)]));
    for (const [list, o] of [[[], { requireImages: true }], [Array.from({ length: 11 }, () => ref())], [[ref(4 * MB + 1)]], [[ref(4 * MB), ref(4 * MB), ref(1)]]]) {
      assert.throws(() => imageModels.validateImageReferences(m, list, o), e => e.status === 400);
    }
  }
  for (const bad of [{}, { model: 'unknown', size: '1024x1024', quality: 'auto' }, { model: SUNBURST }, { model: SUNBURST, size: 'not-a-size', quality: 'auto' }, { model: FLARE }]) assert.throws(() => imageModels.validateImageOptions(bad), e => e.status === 400);
  for (const count of [0, 5, 1.5, '2', null]) assert.throws(() => imageModels.validateImageOptions({ ...OPTS, count }), /数量/);
  assert.deepEqual([imageModels.validateImageOptions(OPTS).count, imageModels.validateImageOptions({ ...OPTS, count: 4 }).count], [1, 4]);
  for (const [n, t] of [['reference.png', 'image/png'], ['reference.JPG', 'image/jpeg'], ['reference.webp', 'image/webp'], ['reference.PNG', '']]) assert.doesNotThrow(() => imageModels.validateImageReferences(SUNBURST, [ref(1024, n, t)]));
  assert.doesNotThrow(() => imageModels.validateImageReferences(SUNBURST, [new File(['png'], 'reference.png', { type: 'image/png' })]));
  for (const bad of [null, { type: 'image/png', size: 1024 }, ref(0), ref(-1), ref(NaN), ref(1.5), ref('1024'), ref(1024, '   '), ref(1024, 'png'), ref(1024, 'a.svg', 'image/png'), ref(1024, 'a.png', 'text/plain'), ref(1024, 'a.gif', 'image/gif'), ref(1024, 'a.bmp', 'image/bmp'), ref(1024, 'a.tiff', 'image/tiff')]) {
    assert.throws(() => imageModels.validateImageReferences(SUNBURST, [bad]), e => e.status === 400);
  }
});

test('Micu 底层 HTTP 协议、全尺寸/画质/多图表单、魔数解码、大 base64、错误分类重试与 600s 超时', async t => {
  await seedMediaSettings({ imageKey: 'server-secret' });
  const received = [];
  const server = createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    received.push({ url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
    res.writeHead(200, { 'content-type': 'application/json', 'x-request-id': 'real-http-test' });
    res.end(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] }));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); return new Promise(r => server.close(r)); });
  const origin = `http://127.0.0.1:${server.address().port}`, origDispatch = undici.Agent.prototype.dispatch;
  const dispMock = t.mock.method(undici.Agent.prototype, 'dispatch', function (opts, h) { assert.deepEqual([opts.headersTimeout, opts.bodyTimeout], [600_000, 600_000]); return origDispatch.call(this, { ...opts, origin }, h); });
  for (const count of [0, 1, 2]) {
    assert.deepEqual((await requestMicuImage({ ...PARAMS, images: makeRefs(count, '参考'), signal: AbortSignal.timeout(5000) })).input, PNG);
    const sent = received[count];
    assert.deepEqual([sent.url, sent.headers.authorization], [`/v1/images/${count ? 'edits' : 'generations'}`, 'Bearer server-secret']);
    if (!count) assert.deepEqual(JSON.parse(sent.body), { ...PARAMS, n: 1, response_format: 'b64_json' });
    else {
      const fd = await new Response(sent.body, { headers: { 'content-type': sent.headers['content-type'] } }).formData();
      const field = count === 1 ? 'image' : 'image[]';
      assert.deepEqual([fd.getAll(field).length, fd.getAll(count === 1 ? 'image[]' : 'image').length, fd.get('prompt'), fd.get('quality'), fd.get('response_format')], [count, 0, PARAMS.prompt, 'low', 'b64_json']);
      assert.deepEqual(Buffer.from(await fd.get(field).arrayBuffer()), PNG);
    }
  }
  dispMock.mock.restore();

  await MediaSettings.deleteMany({});
  await assert.rejects(modelRoutes.resolveMicuImageConfig(), /管理员/);
  await seedMediaSettings({ imageKey: 'server-secret' });
  assert.deepEqual(await modelRoutes.resolveMicuImageConfig(), { apiKey: 'server-secret', endpoint: 'https://www.micuapi.ai/v1/images/generations', editEndpoint: 'https://www.micuapi.ai/v1/images/edits' });

  let expPayload;
  const fm = t.mock.method(undici, 'fetch', async (url, opts) => {
    if (expPayload) assert.deepEqual(JSON.parse(opts.body), { ...expPayload, n: 1, response_format: 'b64_json' });
    return okImg();
  });
  for (const cfg of imageModels.IMAGE_MODELS.filter(m => m.service === 'micu')) {
    for (const s of cfg.sizes) { expPayload = { model: cfg.id, prompt: 'test', size: s.id, quality: 'low' }; await requestMicuImage(expPayload); }
  }
  assert.equal(fm.mock.callCount(), 28);
  expPayload = null;

  fm.mock.resetCalls();
  for (const m of [SUNBURST, FLARE]) for (const c of [0, 1, 2]) for (const q of [undefined, 'auto', 'medium', 'high', 'xhigh', 'max']) {
    fm.mock.mockImplementation(async (url, opts) => {
      const inp = c ? Object.fromEntries(opts.body.entries()) : JSON.parse(opts.body);
      assert.deepEqual([inp.model, inp.quality, url], [m, 'low', `https://www.micuapi.ai/v1/images/${c ? 'edits' : 'generations'}`]);
      return okImg();
    });
    await requestMicuImage({ ...PARAMS, model: m, quality: q, images: makeRefs(c) });
  }
  assert.equal(fm.mock.callCount(), 36);

  const large = Buffer.alloc(8 * MB); PNG.copy(large);
  for (const [buf, mime] of [[Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]), 'image/jpeg'], [Buffer.from('52494646120000005745425056503820060000009d012a01000100', 'hex'), 'image/webp'], [large, 'image/png']]) {
    fm.mock.mockImplementation(async () => Response.json({ data: [{ b64_json: buf.toString('base64'), mime_type: 'image/png' }] }));
    const res = await requestMicuImage(PARAMS);
    assert.deepEqual([res.input, res.mimeType], [buf, mime]);
  }

  const log = t.mock.method(console, 'error', () => {});
  for (const [status, msg, rej, tries] of [[401, /密钥.*无效/, true, 1], [403, /权限/, true, 1], [429, /频繁/, true, 5], [400, /拒绝/, true, 1], [422, /拒绝/, true, 1], [500, /服务.*失败/, false, 5], [503, /服务.*失败/, false, 5]]) {
    fm.mock.resetCalls();
    fm.mock.mockImplementation(async () => Response.json({ error: { code: 'upstream_code', message: 'upstream details' }, request_id: 'failed-request' }, { status }));
    await assert.rejects(requestMicuImage(PARAMS), e => msg.test(e.message) && e.status === status && e.code === 'upstream_code' && e.requestId === 'failed-request' && e.upstreamRejected === rej);
    assert.equal(fm.mock.callCount(), tries);
  }
  for (const [body, status, msg] of [
    [{ error: { message: 'Unsupported value for size: auto', type: 'invalid_request_error', param: 'size' } }, 400, /Unsupported value for size: auto/],
    [{ error: { message: 'upstream: Too Many Requests' } }, 429, /请求过于频繁/], [{ message: 'rate_limit_exceeded' }, 429, /请求过于频繁/],
    [{ error: { message: 'Request rejected by safety system', code: 'moderation_blocked' } }, 400, /Request rejected by safety system/], ['upstream: Too Many Requests', 429, /请求过于频繁/],
  ]) {
    fm.mock.resetCalls(); log.mock.resetCalls();
    fm.mock.mockImplementation(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 400, headers: { 'x-request-id': 'rejected-request' } }));
    await assert.rejects(requestMicuImage(PARAMS), e => e.status === status && e.upstreamStatus === 400 && e.upstreamRejected === true && e.requestId === 'rejected-request' && msg.test(e.message) && (status !== 429 || e.code === 'UPSTREAM_RATE_LIMITED') && (!body.error?.param || (e.upstreamType === 'invalid_request_error' && e.upstreamParam === 'size')));
    assert.equal(fm.mock.callCount(), status === 429 ? 5 : 1);
    const [label, details] = log.mock.calls[0].arguments;
    assert.deepEqual([label, details.model, details.size, details.quality, details.inputImageCount, details.upstreamStatus, details.requestId, Object.hasOwn(details, 'prompt')], ['[Micu Image] request failed:', PARAMS.model, PARAMS.size, PARAMS.quality, 0, 400, 'rejected-request', false]);
  }

  log.mock.resetCalls();
  fm.mock.mockImplementation(async () => Response.json({ error: { message: `Invalid key server-secret; Authorization: Bearer upstream-private-token; sk-provider-secret; ${'detail '.repeat(300)}` } }, { status: 400 }));
  await assert.rejects(requestMicuImage(PARAMS), e => /Invalid key/.test(e.message) && !/server-secret|upstream-private-token|sk-provider-secret/.test(e.message) && e.upstreamMessage.length <= 800);
  assert.doesNotMatch(JSON.stringify(log.mock.calls[0].arguments), /server-secret|upstream-private-token|sk-provider-secret/);

  fm.mock.resetCalls(); fm.mock.mockImplementation(async () => { throw new TypeError('fetch failed'); });
  await assert.rejects(requestMicuImage(PARAMS), e => e.status === 502 && /无法连接/.test(e.message) && e.upstreamRejected !== true);
  assert.equal(fm.mock.callCount(), 5);
  for (const body of [{ data: [] }, { data: [{ url: 'https://example.com/i.png' }] }, { data: [{ b64_json: `${PNG.toString('base64')}!` }] }, { data: [{ b64_json: Buffer.from('not an image').toString('base64') }] }]) {
    fm.mock.resetCalls(); fm.mock.mockImplementation(async () => Response.json({ ...body, request_id: 'bad-result' }));
    await assert.rejects(requestMicuImage(PARAMS), e => e.status === 502 && e.code === 'INVALID_UPSTREAM_RESPONSE' && e.requestId === 'bad-result' && e.upstreamRejected !== true);
    assert.equal(fm.mock.callCount(), 5);
  }
  fm.mock.mockImplementation(async () => new Response('Access denied', { status: 403, headers: { 'x-request-id': 'denied-id' } }));
  await assert.rejects(requestMicuImage(PARAMS), { status: 403, requestId: 'denied-id', upstreamRejected: true, message: /权限/ });

  const waits = [];
  t.mock.method(timers, 'setTimeout', async ms => { waits.push(ms); });
  let calls = 0;
  fm.mock.mockImplementation(async () => Response.json({ error: { message: 'temporarily unavailable' }, request_id: `a-${++calls}` }, { status: 503 }));
  await assert.rejects(requestMicuImage(PARAMS), e => calls === 5 && e.attempts.map(a => a.requestId).join() === 'a-1,a-2,a-3,a-4,a-5');
  assert.deepEqual(waits, [1000, 2000, 4000, 8000]);

  t.mock.method(timers, 'setTimeout', async () => {});
  calls = 0; fm.mock.mockImplementation(async () => ++calls === 1 ? Promise.reject(new TypeError('fetch failed')) : okImg());
  assert.deepEqual([await requestMicuImage(PARAMS), calls], [{ input: PNG, mimeType: 'image/png' }, 2]);
  calls = 0; fm.mock.mockImplementation(async () => { calls++; return Response.json({ error: { code: 'insufficient_quota', message: 'insufficient balance' } }, { status: 429 }); });
  await assert.rejects(requestMicuImage(PARAMS), /insufficient balance/); assert.equal(calls, 1);

  const started = deferred();
  fm.mock.resetCalls(); fm.mock.mockImplementation((_u, { signal }) => { started.resolve(); return rejectOnAbort(signal); });
  const pre = new AbortController(); pre.abort();
  await assert.rejects(requestMicuImage({ ...PARAMS, signal: pre.signal }), { name: 'AbortError' }); assert.equal(fm.mock.callCount(), 0);
  const mid = new AbortController(), pend = requestMicuImage({ ...PARAMS, signal: mid.signal });
  await started.promise; mid.abort(new Error('cancel'));
  await assert.rejects(pend, e => e.name === 'AbortError' && e.upstreamRejected !== true); assert.equal(fm.mock.callCount(), 1);

  const waitCtrl = new AbortController(), waiting = deferred();
  t.mock.method(timers, 'setTimeout', (_ms, _v, { signal }) => { waiting.resolve(); return rejectOnAbort(signal); });
  fm.mock.resetCalls(); fm.mock.mockImplementation(async () => { throw new TypeError('net'); });
  const wp = assert.rejects(requestMicuImage({ ...PARAMS, signal: waitCtrl.signal }), e => e.name === 'AbortError' && e.attempts.length === 1 && e.attempts[0].upstreamRejected === false);
  await waiting.promise; waitCtrl.abort(); await wp; assert.equal(fm.mock.callCount(), 1);

  const storeCtrl = new AbortController();
  fm.mock.resetCalls(); fm.mock.mockImplementation(async () => { const r = okImg(); storeCtrl.abort(); return r; });
  await assert.rejects(generateAndStoreMicuImageFile({ ...PARAMS, userId: 'not-valid', signal: storeCtrl.signal }), { name: 'AbortError' });
  assert.equal(fm.mock.callCount(), 1);

  await MediaSettings.updateOne({ _id: 'media' }, { $unset: { 'image.encryptedApiKey': '' } });
  fm.mock.resetCalls();
  await assert.rejects(requestMicuImage(PARAMS), e => /管理员/.test(e.message) && e.status === 503 && e.code === 'SERVICE_NOT_CONFIGURED' && e.requestId === undefined && e.upstreamRejected !== true);
  assert.equal(fm.mock.callCount(), 0);
});

test('Micu 每次尝试的 600 秒时限覆盖等待响应和读取响应体', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(timers, 'setTimeout', async () => {});
  let reqSignal, resolveHeaders, dispatch = deferred();
  t.mock.method(undici, 'fetch', (_u, { signal }) => { reqSignal = signal; return new Promise(r => { resolveHeaders = r; dispatch.resolve(); }); });
  const pending = assert.rejects(requestMicuImage(PARAMS), e => e.status === 504 && e.code === 'UPSTREAM_TIMEOUT' && e.attempts.length === 5);
  for (let i = 0; i < 5; i++) {
    await dispatch.promise; dispatch = deferred();
    t.mock.timers.tick(400_000);
    resolveHeaders({ ok: true, status: 200, headers: new Headers(), json: () => rejectOnAbort(reqSignal) });
    await Promise.resolve(); t.mock.timers.tick(199_999); assert.equal(reqSignal.aborted, false);
    t.mock.timers.tick(1); await new Promise(r => setImmediate(r));
  }
  await pending;
});

test('图片生成/编辑集成、任务工具、全局媒体配置、多图并行与整组取消', async t => {
  t.mock.method(console, 'error', () => {});
  const fm = t.mock.method(undici, 'fetch', async () => okImg());
  const gen = await generateImage({ userId, body: { ...OPTS, prompt: '蓝色花瓶' } });
  assert.deepEqual([gen.status, gen.data.success, (await StoredFile.findOne({ userId, ownerType: 'image-result' }).lean()).size], [200, true, PNG.length]);
  const ed = await editImage({ userId, body: { ...OPTS, prompt: '组合参考图', images: makeRefs(10) } });
  assert.deepEqual([ed.status, ed.data.success], [200, true]);

  for (const count of [0, 1, 2]) {
    const before = await StoredFile.countDocuments({ userId }), detail = count ? 'Invalid quality for this request' : 'Too Many Requests';
    fm.mock.resetCalls(); fm.mock.mockImplementation(async () => Response.json({ error: { message: detail }, request_id: `r-${count}` }, { status: 400 }));
    const res = await (count ? editImage : generateImage)({ userId, body: { ...OPTS, prompt: 'test', images: makeRefs(count) } });
    assert.deepEqual([res.status, res.data.success, res.data.message.includes(detail), await StoredFile.countDocuments({ userId }), fm.mock.callCount()], [count ? 400 : 429, false, true, before, count ? 1 : 5]);
  }
  fm.mock.resetCalls(); fm.mock.mockImplementation(() => { throw new Error('不应发送'); });
  assert.deepEqual([(await generateImage({ userId, body: { ...OPTS, size: '999x999', prompt: 't' } })).status, (await editImage({ userId, body: { ...OPTS, prompt: 't', images: [new File(['bad'], 'f.png', { type: 'image/png' })] } })).status, fm.mock.callCount()], [400, 400, 0]);

  const checkCap = async image => {
    const entries = [];
    await registerMediaTools({ registry: { add: e => entries.push(e) }, task: { _id: new mongoose.Types.ObjectId(), userId, conversationId: new mongoose.Types.ObjectId(), mediaSettings: { image } }, signal: new AbortController().signal, assertActive: async () => {} });
    return { entries, value: await entries.find(e => e.definition.name === 'media_capabilities').execute() };
  };
  assert.ok((await checkCap(OPTS)).value.image.available && (await checkCap(OPTS)).entries.some(e => e.definition.name === 'edit_image'));
  assert.ok(!(await checkCap({ size: 'auto' })).value.image.available && /管理员/.test((await checkCap({ size: 'auto' })).value.image.reason));
  assert.deepEqual(safeMediaSettings({ image: { ...OPTS, apiKey: 'secret' } }), { image: OPTS });

  const createImageTask = async image => {
    await saveMediaSettings({ image: { ...image, enabled: true } });
    const conv = await Conversation.create({ userId, title: '图片创作验收', messages: [{ id: 'u', role: 'user', content: 'g' }, { id: 'a', role: 'model', content: '' }] });
    const rid = crypto.randomUUID();
    const stored = await Task.create({ userId, conversationId: conv._id, requestId: rid, fingerprint: rid, userMessageId: 'u', modelMessageId: 'a', model: 'deepseek-flash', status: 'running', mediaSettings: await getAgentMediaSettings() });
    const task = await Task.findById(stored._id).lean(), entries = [];
    await registerMediaTools({ registry: { add: e => entries.push(e) }, task, signal: new AbortController().signal, assertActive: async () => assert.ok(await Task.exists({ _id: task._id, userId, status: 'running', stopRequested: false })) });
    return { task, tool: n => entries.find(e => e.definition.name === n) };
  };
  for (const saved of [OPTS, { model: FLARE, size: '1152x2048', quality: 'xhigh' }]) {
    const { task, tool } = await createImageTask(saved), ups = [];
    fm.mock.mockImplementation(async (url, init) => {
      const editing = String(url).endsWith('/edits');
      const inp = editing ? Object.fromEntries(init.body.entries()) : JSON.parse(init.body);
      assert.deepEqual([inp.model, inp.size, inp.quality], [saved.model, saved.size, 'low']);
      if (editing) assert.deepEqual(Buffer.from(await init.body.getAll('image')[0].arrayBuffer()), PNG);
      ups.push(editing ? 'edit' : 'generate'); return okImg();
    });
    const g = await tool('generate_image').execute({ prompt: '蓝色花瓶', name: '原始花瓶' }, { callId: 'gen' });
    const e = await tool('edit_image').execute({ prompt: '把花瓶改成绿色', name: '绿色花瓶', imageFileIdsJson: JSON.stringify([g.artifacts[0].fileId]) }, { callId: 'ed' });
    const rec = await Task.findById(task._id).lean();
    assert.deepEqual([g.completed, e.completed, rec.mediaSettings.image, rec.artifacts.map(i => i.fileId), rec.mediaTasks.map(i => i.status), await TaskEvent.countDocuments({ taskId: task._id, type: 'artifact' }), ups], [true, true, { ...saved, quality: 'low', count: 1 }, [g.artifacts[0].fileId, e.artifacts[0].fileId], ['completed', 'completed'], 2, ['generate', 'edit']]);
    for (const r of [g, e]) {
      const f = await StoredFile.findOne({ fileId: r.artifacts[0].fileId, userId }).lean();
      assert.deepEqual([f.ownerType, f.ownerId, f.category, await readStoredFileBuffer(f)], ['task', String(task._id), 'image', PNG]);
    }
    await assert.rejects(tool('generate_image').execute({ prompt: '蓝色花瓶', name: '重' }, { callId: 'gen' }), /重复提交/);
  }

  await MediaSettings.deleteMany({});
  await saveMediaSettings({ audio: { voiceId: '933563129e564b19a115bedd57b7406a', model: 'eleven_multilingual_v2' } });
  assert.deepEqual([(await getMediaSettings()).image.model, (await getMediaSettings()).image.enabled], [SUNBURST, false]);
  await saveMediaSettings({ image: { size: '2048x1152' } }); assert.equal((await getMediaSettings()).image.size, '2048x1152');
  await seedMediaSettings({ imageKey: 'test-image-key' });
  const { saveAdminModelSettings } = await import('../../lib/server/models/service.js');
  const { DEFAULT_MODEL_SETTINGS } = await import('../../lib/server/models/config.js');
  await saveAdminModelSettings({ ...DEFAULT_MODEL_SETTINGS, apiKey: 'ds-key', voiceId: 'tide' }, userId);
  await saveMediaSettings({ audio: { voiceId: '933563129e564b19a115bedd57b7406a', enabled: true } });
  await clearSharedVoice('elevenlabs', '933563129e564b19a115bedd57b7406a');
  assert.deepEqual([(await getAgentMediaSettings()).audio, (await getMediaSettings()).audio.hasApiKey], [{ provider: 'deepseek', voiceId: 'tide' }, true]);
  for (const [patch, re] of [[{ minimaxAudio: { pitch: 1.5 } }, /整数/], [{ minimaxAudio: { provider: 'elevenlabs' } }, /MiniMax/], [{ minimaxAudio: { baseUrl: 'https://api.minimax.io', apiKey: 'k' } }, /国内版/], [{ image: { size: 'invalid' } }, /尺寸/], [{ image: { baseUrl: 'http://127.0.0.1' } }, /HTTPS/], [{ image: { baseUrl: 'https://example.com' } }, /重新填写密钥/]]) await assert.rejects(saveMediaSettings(patch), re);
  const mm = await saveMediaSettings({ minimaxAudio: { voiceId: 'Chinese (Mandarin)_News_Anchor', emotion: 'calm', speed: 1.2 } });
  assert.deepEqual([mm.minimaxAudio.voiceId, mm.minimaxAudio.hasApiKey, JSON.stringify(mm).includes('encryptedApiKey')], ['Chinese (Mandarin)_News_Anchor', true, false]);
  await clearSharedVoice('minimax', 'Chinese (Mandarin)_News_Anchor');
  const savedImg = await saveMediaSettings({ image: { enabled: true, ...OPTS, apiKey: 'global-image-secret' } });
  assert.ok(savedImg.image.hasApiKey && !JSON.stringify(savedImg).includes('global-image-secret') && !JSON.stringify(await MediaSettings.findById('media').lean()).includes('global-image-secret'));
  const rt = await getAgentMediaSettings(); assert.deepEqual([rt.image.model, rt.image.baseUrl, rt.image.encryptedApiKey], [SUNBURST, undefined, undefined]);
  await saveMediaSettings({ image: { enabled: false } }); assert.equal((await getAgentMediaSettings()).image, undefined);
  await seedMediaSettings({ imageKey: 'test-image-key' });

  let calls = 0; const rels = [];
  fm.mock.mockImplementation(async () => { const i = calls++; await new Promise(r => { rels[i] = r; setTimeout(r, 100); if (rels.length === 4) rels.toReversed().forEach(fn => fn()); }); return i === 1 ? Response.json({ error: { message: 'content policy violation' } }, { status: 400 }) : okImg(); });
  const batch = await generateImage({ userId, body: { ...OPTS, count: 4, prompt: '四张花瓶' } });
  assert.deepEqual([batch.status, batch.data.results.map(i => i.success), calls], [200, [true, false, true, true], 4]);
  const { task: bt, tool: btool } = await createImageTask({ ...OPTS, count: 3 });
  calls = 0; fm.mock.mockImplementation(async () => ++calls === 2 ? Response.json({ error: { message: 'safety rejection' } }, { status: 400 }) : okImg());
  const aRes = await btool('generate_image').execute({ prompt: '花瓶', name: '花瓶' }, { callId: 'b' });
  assert.deepEqual([aRes.artifacts.length, aRes.failures.length, (await Task.findById(bt._id).lean()).artifacts.length], [2, 1, 2]);
  for (const last of ['success', 'rejected']) {
    calls = 0; fm.mock.mockImplementation(async () => ++calls === 1 ? Promise.reject(new TypeError('net')) : (last === 'success' ? okImg() : Response.json({ error: { code: 'insufficient_quota' } }, { status: 429 })));
    const r = await generateImage({ userId, body: { ...OPTS, prompt: '花瓶' } });
    assert.deepEqual([calls, r.data.success, last === 'rejected' ? r.status : 200], [2, last === 'success', last === 'rejected' ? 429 : 200]);
  }
  fm.mock.resetCalls(); fm.mock.mockImplementation(async () => okImg());
  const cm = t.mock.method(StoredFile, 'create', async () => { throw Object.assign(new Error('INTERNAL_STORAGE_MARKER'), { status: 500 }); });
  const sf = await generateImage({ userId, body: { ...OPTS, prompt: '花瓶' } }); cm.mock.restore();
  assert.deepEqual([sf.data.success, sf.data.message, sf.data.results[0].message, fm.mock.callCount()], [false, '图片处理失败', '图片处理失败', 1]);
  const broken = { prompt: '花瓶' }; Object.defineProperty(broken, 'model', { get() { throw new Error('INTERNAL'); } });
  assert.deepEqual([(await generateImage({ userId, body: broken })).status, (await generateImage({ userId, body: broken })).data.message], [500, '图片处理失败']);
  const ctrl = new AbortController(), st = deferred(); calls = 0;
  fm.mock.mockImplementation((_u, { signal }) => { if (++calls === 4) st.resolve(); return rejectOnAbort(signal); });
  const pend = generateImage({ userId, body: { ...OPTS, count: 4, prompt: '花瓶' }, signal: ctrl.signal });
  await st.promise; ctrl.abort(); const ab = await pend;
  assert.ok(calls === 4 && ab.data.results.length === 4 && ab.data.results.every(i => !i.success && i.status === 499));
});

test('聊天图片 API 流式生成编辑/重做/异常脱敏与图片历史分页隔离删除', async t => {
  t.mock.method(console, 'error', () => {});
  const fm = t.mock.method(undici, 'fetch', async () => okImg());
  for (const model of [SUNBURST, FLARE]) {
    const options = { model, size: '1024x1024', quality: 'auto' }, effective = { ...options, quality: 'low', count: 1 };
    let calls = 0;
    fm.mock.mockImplementation(async (url, init) => {
      calls++;
      if (calls === 1) assert.deepEqual(JSON.parse(init.body), { model, size: '1024x1024', quality: 'low', prompt: '蓝色花瓶', n: 1, response_format: 'b64_json' });
      else assert.deepEqual([init.body.get('model'), init.body.get('quality'), init.body.getAll(calls === 2 ? 'image' : 'image[]').length], [model, 'low', calls - 1]);
      return okImg();
    });
    const inp = { model, prompt: '蓝色花瓶', history: [], config: { media: options } };
    const r1 = await callChat(inp), cid = r1.headers.get('x-conversation-id'), ev1 = await r1.text();
    assert.ok(r1.status === 200 && /image_gen_complete/.test(ev1) && !/credit_|stream_error/.test(ev1));
    const first = (await Conversation.findById(cid).lean()).messages[1].parts[0].inlineData;
    assert.doesNotMatch(await (await callChat({ ...inp, conversationId: cid, config: { media: options, images: [first] } })).text(), /stream_error/);
    const second = (await Conversation.findById(cid).lean()).messages[3].parts[0].inlineData;
    assert.match(await (await callChat({ ...inp, conversationId: cid, config: { media: options, images: [first, second] } })).text(), /image_gen_complete/);
    assert.equal(calls, 3);
    const restored = safeConversation(await Conversation.findById(cid).lean()).messages.slice(0, 1);
    assert.deepEqual(restored[0].providerState.media, effective); restored[0].providerState.media.quality = 'high';
    fm.mock.mockImplementation(async (_u, init) => { assert.equal(JSON.parse(init.body).quality, 'low'); return okImg(); });
    assert.match(await (await callChat({ ...inp, conversationId: cid, mode: 'regenerate', messages: restored })).text(), /image_gen_complete/);
  }
  fm.mock.resetCalls(); fm.mock.mockImplementation(async () => Response.json({ error: { message: 'upstream: Too Many Requests' } }, { status: 400 }));
  const rejEv = await (await callChat({ model: SUNBURST, prompt: 't', history: [], config: { media: { size: '1024x1024', quality: 'auto' } } })).text();
  assert.ok(/stream_error/.test(rejEv) && /请求过于频繁.*Too Many Requests/.test(rejEv) && !/image_gen_complete/.test(rejEv) && fm.mock.callCount() === 5);
  fm.mock.resetCalls();
  assert.deepEqual([(await callChat({ model: SUNBURST, prompt: 't', history: [], config: { media: { size: '999x999' } } })).status, (await callChat({ model: SUNBURST, prompt: 't', history: [], config: { media: { size: '1024x1024' }, images: [{ fileId: crypto.randomUUID() }] } })).status, fm.mock.callCount()], [400, 404, 0]);
  const fMock = t.mock.method(User, 'findById', () => { throw new Error('internal-secret'); });
  const e500 = await callChat({ model: SUNBURST, prompt: 't', history: [], config: { media: { size: '1024x1024' } } }); fMock.mock.restore();
  assert.deepEqual([e500.status, await e500.json()], [500, { error: '媒体生成失败' }]);
  fm.mock.mockImplementation(async () => okImg());
  const origUpd = Conversation.findOneAndUpdate.bind(Conversation); let uCount = 0;
  const uMock = t.mock.method(Conversation, 'findOneAndUpdate', (...a) => ++uCount === 2 ? (() => { throw new Error('internal-stream-secret'); })() : origUpd(...a));
  const sErr = await (await callChat({ model: SUNBURST, prompt: 't', history: [], config: { media: { size: '1024x1024' } } })).text(); uMock.mock.restore();
  assert.ok(/stream_error/.test(sErr) && /媒体生成失败/.test(sErr) && !/internal-stream-secret/.test(sErr));
  let bReqs = 0; fm.mock.mockImplementation(async () => ++bReqs % 3 === 2 ? Response.json({ error: { message: 'content policy rejected' } }, { status: 400 }) : okImg());
  const bIn = { model: SUNBURST, prompt: '三张花瓶', history: [], config: { media: { size: '1024x1024', count: 3 } } };
  const bRes = await callChat(bIn), bCid = bRes.headers.get('x-conversation-id');
  assert.match(await bRes.text(), /image_gen_complete/);
  const bConv = await Conversation.findById(bCid).lean();
  assert.ok(bReqs === 3 && bConv.messages[1].parts.length === 3 && /第 2 张.*content policy/.test(bConv.messages[1].parts[1].text) && bConv.messages[1].providerState.media.options.count === 3);
  assert.match(await (await callChat({ ...bIn, conversationId: bCid, mode: 'regenerate', messages: bConv.messages.slice(0, 1) })).text(), /image_gen_complete/);
  assert.equal(bReqs, 6);

  const owner = await createSessionUser('hist-owner', 'image-history.test'), outsider = await createSessionUser('hist-out', 'image-history.test');
  const mkImg = uid => createStoredFile({ userId: uid, input: Buffer.from('saved-image'), originalName: '我的图片.png', mimeType: 'image/png', extension: 'png', category: 'image', kind: 'media-image', ownerType: 'image-result', ownerId: uid });
  const ids = []; for (let i = 0; i < 26; i++) ids.push((await mkImg(owner.userId)).fileId);
  await mkImg(outsider.userId);
  const callH = (tok, h, url, id) => callRoute(tok, h, url, { params: { id }, route: '/api/media/image/history' });
  assert.equal((await callH(null, historyRoute.GET, 'https://app.test/api/media/image/history')).status, 401);
  const p1 = await (await callH(owner.token, historyRoute.GET, 'https://app.test/api/media/image/history')).json();
  const p2 = await (await callH(owner.token, historyRoute.GET, `https://app.test/api/media/image/history?cursor=${p1.nextCursor}`)).json();
  assert.deepEqual([p1.images.length, !JSON.stringify(p1).includes('storageKey'), p2.images.length, p2.nextCursor], [24, true, 2, null]);
  assert.deepEqual(new Set([...p1.images, ...p2.images].map(f => f.fileId)), new Set(ids));
  const f = await mkImg(owner.userId), delReq = () => new Request(`https://app.test/api/media/image/history/${f.fileId}`, { method: 'DELETE' });
  assert.equal((await callH(outsider.token, deletionRoute.DELETE, delReq(), f.fileId)).status, 404);
  const cRef = await Conversation.create({ userId: owner.userId, title: '引用', messages: [{ id: 'u', role: 'user', content: `/api/files/${f.fileId}` }] });
  assert.equal((await callH(owner.token, deletionRoute.DELETE, delReq(), f.fileId)).status, 409);
  await access(getStoredFileAbsolutePath(f));
  await Conversation.deleteOne({ _id: cRef._id });
  assert.equal((await callH(owner.token, deletionRoute.DELETE, delReq(), f.fileId)).status, 200);
  assert.equal(await StoredFile.exists({ fileId: f.fileId }), null);
  await assert.rejects(access(getStoredFileAbsolutePath(f)), { code: 'ENOENT' });
});
