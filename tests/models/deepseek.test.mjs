import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import test from 'node:test';
import mongoose from 'mongoose';
import { chromium } from 'playwright-chromium';
import undici, { Request as UndiciRequest } from 'undici';
import { setupTestDb, mockDnsLookup } from '../helpers/db.mjs';
import { createSessionUser, callRoute, makeWav, sseResponse } from '../helpers/api.mjs';
import { runDirectChat } from '../../lib/server/providers/directChat.js';
import { sanitizeMessage } from '../../lib/server/conversations/sanitize.js';
import { estimateChatInputTokens } from '../../lib/server/chat/tokenEstimation.js';
import { resolveTaskOutputTokens } from '../../lib/server/workbench/contextBudget.js';
import * as api from '../../lib/server/deepseek/api.js';

await setupTestDb({ storage: true });
mockDnsLookup('93.184.216.34', host => assert.equal(host, 'api.deepseek.com'));
const { default: PlatformSettings } = await import('../../models/PlatformSettings.js');
const { default: Conversation } = await import('../../models/Conversation.js');
const { default: StoredFile } = await import('../../models/StoredFile.js');
const { default: Task } = await import('../../models/WorkbenchTask.js');
const modelService = await import('../../lib/server/models/service.js');
const { DEFAULT_MODEL_SETTINGS } = await import('../../lib/server/models/config.js');
const storage = await import('../../lib/server/storage/service.js');
const dsFiles = await import('../../lib/server/deepseek/files.js');
const dsVoice = await import('../../lib/server/deepseek/voice.js');
const { normalizeRecording } = await import('../../lib/server/deepseek/recording.js');
const { readProjectDocument } = await import('../../lib/server/workbench/documents.js');
const { createTaskTools } = await import('../../lib/server/workbench/tools.js');
const { ownedTask } = await import('../../lib/server/workbench/tasks.js');
const { POST: chatPOST } = await import('../../app/api/chat/route.js');

const wav = (s = 0.2) => makeWav(s, { sampleRate: 16000 });

test('DeepSeek 配置锁定、密钥启停与上下文媒体预算计算', async () => {
  const uid = new mongoose.Types.ObjectId(), settings = { ...DEFAULT_MODEL_SETTINGS, apiKey: 'admin-secret-key' };
  assert.deepEqual(await modelService.getPublicModels(), { models: [], defaultModelId: null });
  await assert.rejects(modelService.getModelConnection(), e => e.status === 503);
  const saved = await modelService.saveAdminModelSettings(settings, uid);
  assert.ok((await PlatformSettings.findById('platform').lean()).modelConfig.encryptedApiKey.data);
  const conn = await modelService.getModelConnection();
  assert.deepEqual([conn.provider.apiKey, conn.provider.baseUrl, conn.model.id, conn.model.provider, conn.model.requestOptions.reasoning], [settings.apiKey, 'https://api.deepseek.com', 'deepseek-flash', 'deepseek', { effort: 'high' }]);
  for (const r of [saved, await modelService.getPublicModels(), await modelService.getAdminModelSettings()]) assert.doesNotMatch(JSON.stringify(r), /admin-secret-key|encryptedApiKey|"iv"|"tag"/);
  for (const p of [{ baseUrl: 'https://other.example.com' }, { protocol: 'messages' }, { modelId: 'deepseek-v4-pro' }, { reasoningEffort: 'invalid' }, { voiceId: 'invalid' }, { maxOutputTokens: 393217 }]) assert.throws(() => modelService.validateModelSettings({ ...settings, ...p }));
  await modelService.saveAdminModelSettings({ ...settings, apiKey: '', displayName: '助手', voiceId: 'tide' }, uid);
  assert.deepEqual([(await modelService.getModelConnection()).provider.apiKey, (await modelService.getAdminModelSettings()).config.voiceId], [settings.apiKey, 'tide']);
  await modelService.saveAdminModelSettings({ ...settings, apiKey: '', clearApiKey: true }, uid);
  assert.deepEqual(await modelService.getPublicModels(), { models: [], defaultModelId: null });
  await assert.rejects(modelService.getModelConnection(), e => e.status === 503);

  const img = { type: 'input_image', image_url: `data:image/png;base64,${'a'.repeat(100000)}` };
  const one = estimateChatInputTokens({ inputPayload: { messages: [img] }, files: [{ category: 'image' }] });
  const two = estimateChatInputTokens({ inputPayload: { messages: [img, img] }, files: [{ category: 'image' }] });
  assert.ok(one >= 4096 && one < 4200 && two - one >= 4096);
  const big = 'a'.repeat(1000000);
  for (const item of [{ type: 'input_image', image_url: `data:image/png;base64,${big}` }, { type: 'image_url', image_url: { url: `data:image/png;base64,${big}` } }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: big } }]) {
    const est = estimateChatInputTokens({ inputPayload: { messages: [item, item] } });
    assert.ok(est >= 8192 && est < 8300);
  }
  const mc = { provider: 'deepseek', contextWindow: 1048576, maxOutputTokens: 393216, nativeInputs: ['text', 'image', 'document'] };
  assert.deepEqual([resolveTaskOutputTokens({ inputPayload: 'hi', modelConfig: mc }), resolveTaskOutputTokens({ inputPayload: 'x'.repeat(3127726), modelConfig: mc })], [393216, 6000]);
  assert.throws(() => resolveTaskOutputTokens({ inputPayload: 'x'.repeat(3145726), modelConfig: mc }), /资料过多/);
});

test('Responses 协议直连、工具回传、多模态注入、长状态校验、原生搜索与安全拒答撤回', async () => {
  const fixtureKey = 'protocol-test-key';
  const connection = { model: { id: 'test-agent', upstreamModel: 'test-agent', defaultOutputTokens: 8192, supportsTools: true, requestOptions: {} }, provider: { id: 'test-provider', protocol: 'responses', baseUrl: 'https://models.example.com/v1', apiKey: fixtureKey } };
  const base = { connection, messages: [{ role: 'user', content: '查询编号' }], system: '中文回答', onText() {}, onThought() {} };
  const tool = { name: 'lookup', description: '查询编号', parameters: { type: 'object', properties: {}, additionalProperties: false } };
  const reasoning = (text = '整理查询结果') => ({ type: 'reasoning', id: 'reasoning-id', content: [{ type: 'reasoning_text', text }], summary: [] });
  const message = (text = '编号 42') => ({ type: 'message', id: 'message-id', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] });
  const terminal = (output, type = 'response.completed', extra = {}) => ({ type, response: { id: 'response-id', status: type.split('.')[1], output, ...extra } });
  const completed = () => sseResponse([{ type: 'response.reasoning_text.delta', delta: '整理查询结果' }, { type: 'response.output_text.delta', delta: '编号 42' }, terminal([reasoning(), message()])]);
  const toolReply = () => sseResponse([{ type: 'response.reasoning_text.delta', delta: '查询工具提供的编号' }, { type: 'response.function_call_arguments.delta', delta: '{' }, { type: 'response.function_call_arguments.delta', delta: '}' }, terminal([reasoning('查询工具提供的编号'), { type: 'function_call', id: 'function-id', call_id: 'lookup-1', name: 'lookup', arguments: '{}' }])]);
  const storedMsg = ps => ({ role: 'model', type: 'text', content: '编号 42', parts: [{ text: '编号 42' }], providerState: ps });

  let req; const texts = [], thoughts = [];
  const res = await runDirectChat({ ...base, model: 'client-selected-model', onText: v => texts.push(v), onThought: v => thoughts.push(v), fetchImpl: async (u, init) => { req = { url: String(u), headers: new Headers(init.headers), body: JSON.parse(init.body) }; return completed(); } });
  assert.deepEqual([req.url, req.headers.get('authorization'), req.body.model, req.body.max_output_tokens, req.body.instructions, texts, thoughts, res.text, res.providerState.responses.model], ['https://models.example.com/v1/responses', `Bearer ${fixtureKey}`, 'test-agent', 8192, '中文回答', ['编号 42'], ['整理查询结果'], '编号 42', 'test-agent']);
  for (const k of ['reasoning', 'top_p', 'previous_response_id', 'include', 'stream_options', 'store', 'service_tier', 'text', 'max_tokens', 'thinking', 'prompt_cache_key']) assert.equal(req.body[k], undefined);

  let imgBody;
  await runDirectChat({ ...base, messages: [{ role: 'user', content: [{ type: 'text', text: '描述图片' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,aW1hZ2U=' } }] }], resolveMaxOutputTokens: async () => 1024, fetchImpl: async (_u, init) => { imgBody = JSON.parse(init.body); return completed(); } });
  assert.deepEqual([imgBody.input[0].content, imgBody.max_output_tokens], [[{ type: 'input_text', text: '描述图片' }, { type: 'input_image', image_url: 'data:image/png;base64,aW1hZ2U=', detail: 'auto' }], 1024]);

  const reqs = [], calls = [];
  const fetchImpl = async (_u, init) => { reqs.push(JSON.parse(init.body)); return reqs.length === 1 ? toolReply() : completed(); };
  const tRes = await runDirectChat({ ...base, tools: [tool], fetchImpl, executeTool: async c => { calls.push(c); return '42'; } });
  assert.deepEqual([calls, reqs[0].tool_choice, reqs[0].tools, reqs[1].input[1], reqs[1].input[3]], [[{ id: 'lookup-1', name: 'lookup', arguments: '{}' }], 'auto', [{ type: 'function', ...tool }], reasoning('查询工具提供的编号'), { type: 'function_call_output', call_id: 'lookup-1', output: '42' }]);
  const saved = sanitizeMessage(storedMsg(tRes.providerState), 0).providerState;
  await runDirectChat({ ...base, tools: [tool], fetchImpl, messages: [...base.messages, { role: 'assistant', content: tRes.text, providerState: saved }, { role: 'user', content: '继续' }] });
  assert.deepEqual(reqs[2].input.slice(1, 6), saved.responses.items);

  let priorBody;
  await runDirectChat({ ...base, messages: [{ role: 'user', content: '之前的问题' }, { role: 'assistant', content: '之前的回答', providerState: { responses: { model: 'prior', providerId: 'prior', items: [{ role: 'system', content: 'obsolete' }] } } }, { role: 'user', content: '继续' }], fetchImpl: async (_u, init) => { priorBody = JSON.parse(init.body); return completed(); } });
  assert.ok(priorBody.input[1].content === '之前的回答' && !JSON.stringify(priorBody).includes('obsolete'));

  const imgReqs = []; let pendingImg = false;
  const image = { type: 'input_image', image_url: 'data:image/png;base64,aW1hZ2U=', detail: 'auto' }, injected = { role: 'user', content: [image] };
  const mmRes = await runDirectChat({ ...base, tools: [tool], fetchImpl: async (_u, init) => { imgReqs.push(JSON.parse(init.body)); return imgReqs.length === 1 ? toolReply() : completed(); }, prepareMessages: async inp => { if (pendingImg) { inp.push(injected); pendingImg = false; } return inp; }, executeTool: async () => { pendingImg = true; return [{ type: 'input_image', image_url: image.image_url }]; } });
  assert.deepEqual([imgReqs[1].input[3].output, imgReqs[1].input[4], sanitizeMessage(storedMsg(mmRes.providerState), 0).providerState.responses.items[3]], [[image], injected, injected]);

  for (const [tools, maxToolPasses] of [[[{ ...tool, name: 'other' }], 2], [[tool], 1]]) {
    let c = 0; await assert.rejects(runDirectChat({ ...base, tools, maxToolPasses, executeTool: async () => { c++; return '42'; }, fetchImpl: async () => toolReply() }), /未授权|轮次已用完/); assert.equal(c, 0);
  }
  await assert.rejects(runDirectChat({ ...base, fetchImpl: async () => sseResponse([{ type: 'response.output_text.delta', delta: '未完成' }]) }), /连接中断/);
  await assert.rejects(runDirectChat({ ...base, fetchImpl: async () => sseResponse([terminal([message()], 'response.incomplete')]) }), /长度上限/);
  let attempts = 0;
  await assert.rejects(runDirectChat({ ...base, fetchImpl: async () => { attempts++; return Response.json({ error: { message: `Authorization: Bearer ${fixtureKey}` } }, { status: 401 }); } }), e => e.status === 503 && !/protocol-test-key|Authorization|Bearer/.test(`${e.stack} ${JSON.stringify(e)}`) && !/deepseek/i.test(e.message));
  assert.equal(attempts, 1);

  const items = [];
  for (let i = 0; i < 101; i++) items.push(reasoning(i === 0 ? '思'.repeat(250001) : '继续'), { type: 'function_call', call_id: `c-${i}`, name: 'lookup', arguments: '{}' }, { type: 'function_call_output', call_id: `c-${i}`, output: '42' });
  items.push(message());
  const big = { responses: { model: 'deepseek-flash', providerId: 'deepseek', items } };
  assert.deepEqual(sanitizeMessage(storedMsg(big), 0).providerState, big);
  const valid = { model: 'deepseek-flash', providerId: 'deepseek', items: [message()] };
  for (const bad of [{ ...valid, model: ' ' }, { ...valid, providerId: ' ' }, { ...valid, items: [{ type: 'function_call_output', call_id: 'm', output: '42' }] }, { ...valid, items: [{ type: 'reasoning', content: [{ type: 'reasoning_text' }] }, message()] }]) assert.throws(() => sanitizeMessage(storedMsg({ responses: bad }), 0), /responses invalid/);

  const wReqs = [], wEvents = [], cites = [];
  const web = { type: 'web_search_call', id: 's1', status: 'completed', kind: 'read_link', action: { type: 'open_page', url: 'https://example.com' }, page: { url: 'https://example.com', title: '来源', published_at: null }, signature: 'signed-page' };
  const webFetch = async (_u, init) => { wReqs.push(JSON.parse(init.body)); return sseResponse([{ type: 'response.output_item.added', output_index: 0, item: { ...web, status: 'in_progress' } }, { type: 'response.output_item.done', output_index: 0, item: web }, { type: 'response.output_text.delta', delta: '编号 42' }, { type: 'response.output_text.annotation.added', annotation: { type: 'url_citation', url: 'https://example.com', title: '来源', start_index: 0, end_index: 5 } }, terminal([web, message()], 'response.completed', { title: '查询编号' })]); };
  const wRes = await runDirectChat({ ...base, webSearchEnabled: true, generateTitle: true, onNativeTool: e => wEvents.push(e), onCitations: list => cites.push(...list), fetchImpl: webFetch });
  assert.deepEqual([wReqs[0].tools, wReqs[0].safety_check, wReqs[0].title, wRes.title, wEvents[1].item.signature, cites[0].url], [[{ type: 'deepseek_web_search' }, { type: 'deepseek_read_url' }], { level: 'high' }, { enabled: true }, '查询编号', 'signed-page', 'https://example.com']);
  await runDirectChat({ ...base, fetchImpl: webFetch, messages: [...base.messages, { role: 'assistant', content: wRes.text, providerState: sanitizeMessage(storedMsg(wRes.providerState), 0).providerState }, { role: 'user', content: '继续' }] });
  assert.equal(wReqs[1].input[1].signature, 'signed-page');

  const reps = [];
  const ref = await runDirectChat({ ...base, onReplace: v => reps.push(v), fetchImpl: async () => sseResponse([{ type: 'response.output_text.delta', delta: '撤回正文' }, { type: 'response.reasoning_text.delta', delta: '撤回思考' }, { type: 'response.incomplete', response: { id: 'b', status: 'incomplete', incomplete_details: { reason: 'content_filter' }, output: [] } }]) });
  assert.ok(ref.refused && ref.thought === '' && reps[0].text === ref.text && !/撤回/.test(JSON.stringify(ref)));
});

test('DeepSeek 工具 API、联网搜索/文件/OCR 集成、公开对话 API 与音频/Chromium 录音转码', async t => {
  const conn = { provider: { apiKey: 'server-key', baseUrl: 'https://api.deepseek.com' }, voiceId: 'tide' };
  const results = [{ title: '官方更新', url: 'https://api-docs.deepseek.com/updates/', summary: '发布应用API', snippet: '发布应用API' }];
  assert.deepEqual((await api.searchDeepSeekWeb('DeepSeek 最新 API', { connection: conn, fetchImpl: async (u, init) => { assert.deepEqual([String(u), JSON.parse(init.body)], ['https://api.deepseek.com/v1/tools/search', { query: 'DeepSeek 最新 API', count: 5, need_content: false }]); return Response.json({ results }); } })).results, results);
  await assert.rejects(api.searchDeepSeekWeb('长'.repeat(129), { connection: conn }), /128/);
  assert.equal((await api.fetchDeepSeekPage('https://93.184.216.34/article', { connection: conn, fetchImpl: async () => Response.json({ title: '原网页', content: '# 网页原文' }) })).content, '# 网页原文');
  await assert.rejects(api.fetchDeepSeekPage('http://127.0.0.1/private', { connection: conn }), /公开|内部/);
  for (const status of [500, 504]) {
    const f = async () => Response.json({ error: { message: 'err' } }, { status });
    await assert.rejects(api.searchDeepSeekWeb('测', { connection: conn, fetchImpl: f }), e => e.upstreamRejected === true);
    await assert.rejects(api.fetchDeepSeekPage('https://93.184.216.34/a', { connection: conn, fetchImpl: f }), e => e.upstreamRejected === true);
    await assert.rejects(api.synthesizeDeepSeekSpeech({ text: '测', voiceId: 'stella' }, { connection: conn, fetchImpl: f }), e => e.upstreamRejected === false);
  }
  const inspect = async (u, init) => {
    const req = new UndiciRequest(u, init); assert.match(req.headers.get('content-type'), /^multipart\/form-data; boundary=/);
    const fd = await req.formData(); assert.equal(await fd.get('file').text(), 'actual-upload-bytes');
    return String(u).endsWith('/files') ? (assert.equal([...fd.keys()][0], 'purpose'), Response.json({ id: 'file-api-wire', purpose: fd.get('purpose') })) : Response.json({ request_id: 'asr-wire', text: '识别成功', duration_ms: 100 });
  };
  await api.uploadDeepSeekFile(new File(['actual-upload-bytes'], 'recording.wav'), { connection: conn, fetchImpl: inspect });
  await api.transcribeDeepSeekSpeech(new File(['actual-upload-bytes'], 'recording.wav'), { connection: conn, fetchImpl: inspect });
  for (const [name, purpose] of [['report.pdf', 'rich_layout_recognition'], ['deck.pptx', 'rich_layout_recognition'], ['data.xlsx', 'user_data'], ['note.md', 'user_data']]) {
    assert.equal((await api.uploadDeepSeekFile(new File(['data'], name), { connection: conn, fetchImpl: async (u, init) => { assert.deepEqual([String(u), new Headers(init.headers).get('Authorization'), [...init.body.keys()][0], init.body.get('purpose')], ['https://api.deepseek.com/files', 'Bearer server-key', 'purpose', purpose]); return Response.json({ id: 'file-api-test', purpose }); } })).id, 'file-api-test');
  }
  const streamWav = makeWav(0.01); streamWav.writeUInt32LE(0xffffffff, 4); streamWav.writeUInt32LE(0xffffffff, 40);
  const fixed = await api.synthesizeDeepSeekSpeech({ text: '测', voiceId: 'stella' }, { connection: conn, fetchImpl: async () => new Response(streamWav, { headers: { 'content-type': 'audio/wav' } }) });
  assert.deepEqual([fixed.audioBuffer.readUInt32LE(4), fixed.audioBuffer.readUInt32LE(40), api.countSpeechCharacters('你好A😀')], [streamWav.length - 8, streamWav.length - 44, 6]);
  await assert.rejects(api.synthesizeDeepSeekSpeech({ text: '中'.repeat(5001), voiceId: 'stella' }, { connection: conn }), /10000/);
  assert.deepEqual(await api.transcribeDeepSeekSpeech(new File(['a'], 'voice.wav'), { connection: conn, fetchImpl: async () => Response.json({ text: '你好' }) }), { text: '你好' });
  await assert.rejects(api.transcribeDeepSeekSpeech(new File(['a'], 'voice.wav'), { connection: conn, fetchImpl: async () => Response.json({ error: { message: 'server-key' } }) }), e => !e.message.includes('server-key'));

  const { userId, token } = await createSessionUser('deepseek@example.test');
  await modelService.saveAdminModelSettings({ ...DEFAULT_MODEL_SETTINGS, apiKey: 'deepseek-server-key' }, userId);
  const makeDoc = (originalName, input, opts = {}) => storage.createStoredFile({ userId, input: Buffer.from(input), originalName, extension: originalName.split('.').at(-1), mimeType: originalName.endsWith('.pdf') ? 'application/pdf' : 'text/markdown', category: 'document', kind: 'library', ownerType: 'library', ...opts });
  const conv = await Conversation.create({ userId, title: '联网验收' });
  const task = await Task.create({ userId, conversationId: conv._id, userMessageId: crypto.randomUUID(), modelMessageId: crypto.randomUUID(), requestId: crypto.randomUUID(), fingerprint: 'search-test', model: 'deepseek-flash', webSearch: { enabled: true } });
  const liveConn = await modelService.getModelConnection();
  const reg = await createTaskTools(task.toObject(), new AbortController().signal, async () => {}, liveConn.model, liveConn);
  const sources = [{ title: '真实官方来源', url: 'https://93.184.216.34/updates', summary: '更新', snippet: '更新' }];
  let reqCount = 0;
  const fm = t.mock.method(undici, 'fetch', async (u, init) => { reqCount++; return String(u).endsWith('/search') ? Response.json({ results: JSON.parse(init.body).query === 'empty' ? [] : sources }) : Response.json({ title: '来源', content: '网页正文' }); });
  const exec = (name, args) => reg.execute({ id: crypto.randomUUID(), name, arguments: JSON.stringify(args) });
  assert.equal(JSON.parse(await exec('deepseek_search', { query: '官方更新' })).results[0].url, sources[0].url);
  assert.equal(JSON.parse(await exec('deepseek_fetch', { url: sources[0].url })).content, '网页正文');
  assert.deepEqual([JSON.parse(await exec('deepseek_search', { query: 'empty' })).results, (await Task.findById(task._id).lean()).citations[0].url, reqCount], [[], sources[0].url, 3]);
  assert.ok(!(await createTaskTools({ ...task.toObject(), webSearch: { enabled: false } }, new AbortController().signal, async () => {}, liveConn.model, liveConn)).definitions().some(tl => ['deepseek_search', 'deepseek_fetch'].includes(tl.name)));
  fm.mock.mockImplementation(async () => { throw new DOMException('用户停止请求', 'AbortError'); });
  await assert.rejects(exec('deepseek_search', { query: '中断' }), /用户停止请求/);
  await Task.updateOne({ _id: task._id }, { $set: { status: 'stopped' } }); assert.equal((await ownedTask(userId, String(task._id))).status, 'stopped');

  let ups = 0, dels = 0;
  fm.mock.mockImplementation(async (u, init) => init.method === 'DELETE' ? (dels++, Response.json({ deleted: true })) : (ups++, Response.json({ id: `file-api-${ups}`, purpose: init.body.get('purpose') })));
  const f1 = await makeDoc('note.md', 'hello');
  const [a, b] = await Promise.all([dsFiles.ensureDeepSeekFile({ file: f1, userId }), dsFiles.ensureDeepSeekFile({ file: f1, userId })]);
  assert.deepEqual([a, ups], [b, 1]);
  await dsFiles.authorizeDeepSeekFile(a, { userId, connection: liveConn });
  await assert.rejects(dsFiles.authorizeDeepSeekFile(a, { userId: String(new mongoose.Types.ObjectId()), connection: liveConn }), e => e.status === 403);
  await assert.rejects(dsFiles.authorizeDeepSeekFile(a, { userId, connection: liveConn, scopeQuery: { ownerType: 'project' } }), e => e.status === 403);
  await writeFile(storage.getStoredFileAbsolutePath(f1), 'updated');
  assert.notEqual(await dsFiles.ensureDeepSeekFile({ file: f1, userId }), a);
  const stored = await StoredFile.findById(f1._id);
  assert.doesNotMatch(JSON.stringify(storage.serializeStoredFile(stored)), /deepseekFiles|server-key|file-api/);
  await storage.deleteStoredFileDocument(stored); assert.deepEqual([dels, await StoredFile.exists({ _id: f1._id })], [2, null]);

  let ocr = 0;
  fm.mock.mockImplementation(async () => Response.json(++ocr === 1 ? { id: 'o1', page_count: 2, pages: [{ index: 0, text: '第一页内容', finish_reason: 'stop' }, { index: 1, text: '第二页内容', finish_reason: 'stop' }] } : { id: 'o2', page_count: 1, pages: [{ index: 0, text: '', finish_reason: 'stop' }] }));
  const scan = await makeDoc('scan.pdf', '%PDF-1.4', { kind: 'chat', ownerType: 'conversation', ownerId: String(conv._id) });
  const blank = await makeDoc('blank.pdf', '%PDF-blank', { kind: 'chat', ownerType: 'conversation', ownerId: String(conv._id) });
  assert.deepEqual([(await readProjectDocument({ userId, fileId: scan.fileId, conversationId: String(conv._id) })).chunks[1].locator, (await readProjectDocument({ userId, fileId: scan.fileId, conversationId: String(conv._id) })).chunks[0].text, (await readProjectDocument({ userId, fileId: blank.fileId, conversationId: String(conv._id) })).chunks.length, (await readProjectDocument({ userId, fileId: blank.fileId, conversationId: String(conv._id) })).chunks.length, ocr], ['第 2 页', '第一页内容', 0, 0, 2]);
  await storage.deleteStoredFileDocument(scan); await storage.deleteStoredFileDocument(blank);

  const chatFile = await makeDoc('chat.md', '对话附件', { kind: 'chat', ownerType: 'temporary' });
  let sent;
  fm.mock.mockImplementation(async (u, init) => init.method === 'DELETE' ? Response.json({ deleted: true }) : String(u).endsWith('/files') ? Response.json({ id: 'file-api-chat', purpose: 'user_data' }) : (sent = JSON.parse(init.body), sseResponse([{ type: 'response.output_text.delta', delta: '已经阅读附件' }, { type: 'response.completed', response: { id: 'c', status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '已经阅读附件', annotations: [] }] }] } }])));
  const chatRes = await callRoute(token, chatPOST, 'http://localhost/api/chat', { method: 'POST', route: '/api/chat', json: { prompt: '请分析附件', history: [], config: { attachments: [storage.serializeStoredFile(chatFile)], webSearch: { enabled: false } } } });
  const chatBody = await chatRes.text();
  assert.ok(chatRes.status === 200 && sent.input.some(i => Array.isArray(i.content) && i.content.some(p => p.type === 'input_file' && p.file_id === 'file-api-chat')), chatBody);
  assert.ok((await Conversation.findOne({ userId, 'messages.parts.fileData.fileId': chatFile.fileId }).lean())?.messages.at(-1).providerState.responses);
  await storage.deleteStoredFileDocument(await StoredFile.findById(chatFile._id));

  fm.mock.mockImplementation(async u => String(u).endsWith('/tts') ? new Response(wav(), { headers: { 'content-type': 'audio/wav' } }) : Response.json({ text: '识别结果' }));
  const tts = await dsVoice.generateDeepSeekSpeech({ userId, body: { text: '你好' } });
  assert.deepEqual([tts.data.success, await storage.readStoredFileBuffer(await storage.findOwnedStoredFile({ userId, fileId: tts.data.generation.audioFileId }))], [true, wav()]);
  const norm = await normalizeRecording(new File([wav()], 'recording'));
  assert.deepEqual([norm.name, norm.type, await dsVoice.recognizeDeepSeekSpeech({ file: norm })], ['recording.wav', 'audio/wav', { text: '识别结果' }]);
  await assert.rejects(normalizeRecording(new File(['invalid'], 'recording')), /无法读取/);

  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  try {
    const page = await browser.newPage();
    const bytes = await page.evaluate(async () => {
      const ctx = new AudioContext(); await ctx.resume();
      const osc = ctx.createOscillator(), dest = ctx.createMediaStreamDestination(); osc.connect(dest); osc.start();
      const rec = new MediaRecorder(dest.stream), parts = []; rec.ondataavailable = e => parts.push(e.data);
      const stopped = new Promise(r => { rec.onstop = r; }); rec.start(1000); await new Promise(r => setTimeout(r, 1200)); rec.stop(); await stopped;
      const out = Array.from(new Uint8Array(await new Blob(parts).arrayBuffer()));
      osc.stop(); dest.stream.getTracks().forEach(tr => tr.stop()); await ctx.close(); return out;
    });
    const convWav = await normalizeRecording(new File([new Uint8Array(bytes)], 'recording', { type: 'audio/webm' }));
    assert.ok(convWav.type === 'audio/wav' && convWav.size > 10000);
    await assert.rejects(normalizeRecording(new File([wav(121)], 'long.wav')), /2 分钟/);
  } finally { await browser.close(); }
});
