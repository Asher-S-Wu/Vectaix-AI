import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rmdir } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import dns from 'node:dns/promises';
import { syncBuiltinESMExports } from 'node:module';
import undici from 'undici';
import { chromium } from 'playwright-chromium';
import { AsyncLocalStorage } from 'node:async_hooks';
globalThis.AsyncLocalStorage = AsyncLocalStorage;

const database = await MongoMemoryServer.create();
const directory = await mkdtemp(path.join(os.tmpdir(), 'vrelay-deepseek-'));
process.env.MONGO_URI = database.getUri(); process.env.STORAGE_ROOT = directory;
process.env.APP_SECRETS_KEY = Buffer.alloc(32, 21).toString('base64');
const { default: dbConnect } = await import('../../lib/db.js');
await dbConnect();
const { default: User } = await import('../../models/User.js');
const { default: Conversation } = await import('../../models/Conversation.js');
const { default: Transaction, ensureCreditTransactionIndexes } = await import('../../models/CreditTransaction.js');
const { default: StoredFile } = await import('../../models/StoredFile.js');
const { saveAdminModelSettings, getModelConnection } = await import('../../lib/server/models/service.js');
const { DEFAULT_MODEL_SETTINGS } = await import('../../lib/server/models/config.js');
const storage = await import('../../lib/server/storage/service.js');
const files = await import('../../lib/server/deepseek/files.js');
const voice = await import('../../lib/server/deepseek/voice.js');
const { normalizeRecording } = await import('../../lib/server/deepseek/recording.js');
const { readProjectDocument } = await import('../../lib/server/workbench/documents.js');
const userId = String((await User.create({ email: 'deepseek@example.test', password: 'test-only' }))._id);
await saveAdminModelSettings({ ...DEFAULT_MODEL_SETTINGS, apiKey: 'deepseek-server-key' }, userId);
await ensureCreditTransactionIndexes();
test.beforeEach(t => { t.mock.method(dns, 'lookup', async host => { assert.equal(host, 'api.deepseek.com'); return [{ address: '93.184.216.34', family: 4 }]; }); syncBuiltinESMExports(); });
test.afterEach(() => { syncBuiltinESMExports(); });
test.after(async () => { await storage.deleteAllStoredFilesForUser(userId); await mongoose.disconnect(); await database.stop(); await rmdir(path.join(directory, 'files')).catch(error => { if (error.code !== 'ENOENT') throw error; }); await rmdir(directory); });

function wav(seconds = 0.2) {
  const data = Buffer.alloc(44 + Math.round(16000 * seconds) * 2);
  data.write('RIFF'); data.writeUInt32LE(data.length - 8, 4); data.write('WAVEfmt ', 8); data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22); data.writeUInt32LE(16000, 24); data.writeUInt32LE(32000, 28); data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(data.length - 44, 40);
  return data;
}

test('Agent搜索、阅读网页保存真实来源和实际费用，空结果不收费，关闭搜索不提供工具', async t => {
  const { default: Task } = await import('../../models/WorkbenchTask.js');
  const { createTaskTools } = await import('../../lib/server/workbench/tools.js');
  const conversation = await Conversation.create({ userId, title: '联网验收' });
  const task = await Task.create({ userId, conversationId: conversation._id, userMessageId: crypto.randomUUID(), modelMessageId: crypto.randomUUID(), requestId: crypto.randomUUID(), fingerprint: 'search-test', model: 'deepseek-flash', webSearch: { enabled: true } });
  const connection = await getModelConnection();
  const registry = await createTaskTools(task.toObject(), new AbortController().signal, async () => {}, connection.model, connection);
  const sources = [{ title: '真实官方来源', url: 'https://93.184.216.34/updates', summary: '实际更新内容', snippet: '更新' }];
  let requests = 0;
  t.mock.method(undici, 'fetch', async (url, init) => {
    requests++;
    const body = JSON.parse(init.body);
    if (String(url).endsWith('/search')) return Response.json({ results: body.query === 'empty' ? [] : sources });
    assert.equal(String(url), 'https://api.deepseek.com/v1/tools/fetch');
    return Response.json({ title: '真实官方来源', content: '网页核实后的正文' });
  });
  const execute = (name, args) => registry.execute({ id: crypto.randomUUID(), name, arguments: JSON.stringify(args) });
  assert.equal(JSON.parse(await execute('deepseek_search', { query: '官方更新' })).results[0].url, sources[0].url);
  assert.equal(JSON.parse(await execute('deepseek_fetch', { url: sources[0].url })).content, '网页核实后的正文');
  assert.deepEqual(JSON.parse(await execute('deepseek_search', { query: 'empty' })).results, []);
  const saved = await Task.findById(task._id).lean();
  assert.equal(saved.costCny, 0.01); assert.equal(saved.citations[0].url, sources[0].url);
  const charges = await Transaction.find({ userId, 'usage.taskId': String(task._id) }).sort({ createdAt: 1 }).lean();
  assert.deepEqual(charges.map(item => item.actualCostCny), [0.005, 0.005, 0]);
  assert.ok(charges.every(item => item.status === 'settled'));
  const disabled = await createTaskTools({ ...task.toObject(), webSearch: { enabled: false } }, new AbortController().signal, async () => {}, connection.model, connection);
  assert.ok(!disabled.definitions().some(tool => ['deepseek_search', 'deepseek_fetch'].includes(tool.name)));
  assert.equal(requests, 3);
});

test('已发出的联网请求中断后保留任务对账编号，待核对状态可同步到对话', async t => {
  const { default: Task } = await import('../../models/WorkbenchTask.js');
  const { createTaskTools } = await import('../../lib/server/workbench/tools.js');
  const { ownedTask } = await import('../../lib/server/workbench/tasks.js');
  const conversation = await Conversation.create({ userId, title: '取消联网请求' });
  const task = await Task.create({ userId, conversationId: conversation._id, userMessageId: crypto.randomUUID(), modelMessageId: crypto.randomUUID(), requestId: crypto.randomUUID(), fingerprint: 'interrupted-search', model: 'deepseek-flash', webSearch: { enabled: true } });
  const connection = await getModelConnection();
  const registry = await createTaskTools(task.toObject(), new AbortController().signal, async () => {}, connection.model, connection);
  t.mock.method(undici, 'fetch', async () => { throw new DOMException('用户停止请求', 'AbortError'); });
  await assert.rejects(registry.execute({ id: crypto.randomUUID(), name: 'deepseek_search', arguments: JSON.stringify({ query: '中断搜索' }) }), /用户停止请求/);
  await Task.updateOne({ _id: task._id }, { $set: { status: 'stopped' } });
  const saved = await ownedTask(userId, String(task._id));
  assert.equal(typeof saved.activeOperationId, 'string');
  assert.equal(saved.billingReviewRequired, true);
  const charge = await Transaction.findOne({ operationId: saved.activeOperationId }).lean();
  assert.equal(charge.status, 'review_required');
  assert.equal(charge.actualCostCny, null);
});

test('原生文件绑定账号和内容版本，重复读取不重复上传，删除同步清理上游', async t => {
  let uploads = 0, deletes = 0;
  t.mock.method(undici, 'fetch', async (url, init) => {
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer deepseek-server-key');
    if (init.method === 'DELETE') { deletes++; return Response.json({ deleted: true }); }
    assert.equal(String(url), 'https://api.deepseek.com/files'); uploads++;
    return Response.json({ id: `file-api-${uploads}`, purpose: init.body.get('purpose') });
  });
  const file = await storage.createStoredFile({ userId, input: Buffer.from('hello'), originalName: 'note.md', extension: 'md', mimeType: 'text/markdown', category: 'document', kind: 'library', ownerType: 'library' });
  const [a, b] = await Promise.all([files.ensureDeepSeekFile({ file, userId }), files.ensureDeepSeekFile({ file, userId })]);
  assert.equal(a, b); assert.equal(uploads, 1);
  const connection = await getModelConnection();
  await files.authorizeDeepSeekFile(a, { userId, connection });
  await assert.rejects(files.authorizeDeepSeekFile(a, { userId: String(new mongoose.Types.ObjectId()), connection }), error => error.status === 403);
  await assert.rejects(files.authorizeDeepSeekFile(a, { userId, connection, scopeQuery: { ownerType: 'project' } }), error => error.status === 403);
  await writeFile(storage.getStoredFileAbsolutePath(file), 'updated');
  assert.notEqual(await files.ensureDeepSeekFile({ file, userId }), a);
  assert.equal(uploads, 2);
  const stored = await StoredFile.findById(file._id);
  assert.doesNotMatch(JSON.stringify(storage.serializeStoredFile(stored)), /deepseekFiles|server-key|file-api/);
  await storage.deleteStoredFileDocument(stored);
  assert.equal(deletes, 2); assert.equal(await StoredFile.exists({ _id: file._id }), null);
});

test('原生图文解析可使用且未返回页数时仅记待核对，不按估计收费', async t => {
  t.mock.method(undici, 'fetch', async (url, init) => init.method === 'DELETE' ? Response.json({ deleted: true }) : Response.json({ id: 'file-api-pdf', purpose: 'rich_layout_recognition' }));
  const file = await storage.createStoredFile({ userId, input: Buffer.from('%PDF-1.4'), originalName: 'scan.pdf', extension: 'pdf', mimeType: 'application/pdf', category: 'document', kind: 'library', ownerType: 'library' });
  assert.equal(await files.ensureDeepSeekFile({ file, userId }), 'file-api-pdf');
  const transaction = await Transaction.findOne({ userId, feature: 'deepseek_file', 'usage.fileId': file.fileId }).lean();
  assert.equal(transaction.status, 'review_required'); assert.equal(transaction.actualCostCny, null);
  await storage.deleteStoredFileDocument(await StoredFile.findById(file._id));
});

test('文档文字预览按OCR真实页数计费并复用已识别结果', async t => {
  let count = 0;
  t.mock.method(undici, 'fetch', async (url, init) => {
    assert.equal(String(url), 'https://api.deepseek.com/v1/tools/ocr'); assert.equal(init.body.get('purpose'), 'text_recognition'); count++;
    return Response.json({ id: 'ocr-test', page_count: 2, pages: [{ index: 0, text: '第一页内容', finish_reason: 'stop' }, { index: 1, text: '第二页内容', finish_reason: 'stop' }] });
  });
  const conversation = await Conversation.create({ userId, title: 'OCR' });
  const file = await storage.createStoredFile({ userId, input: Buffer.from('%PDF-1.4'), originalName: 'scan.pdf', extension: 'pdf', mimeType: 'application/pdf', category: 'document', kind: 'chat', ownerType: 'conversation', ownerId: String(conversation._id) });
  const scope = { userId, fileId: file.fileId, conversationId: String(conversation._id) };
  assert.equal((await readProjectDocument(scope)).chunks[1].locator, '第 2 页');
  assert.equal((await readProjectDocument(scope)).chunks[0].text, '第一页内容'); assert.equal(count, 1);
  const transaction = await Transaction.findOne({ userId, feature: 'deepseek_ocr' }).lean();
  assert.equal(transaction.status, 'settled'); assert.equal(transaction.actualCostCny, 0.003);
  await storage.deleteStoredFileDocument(file);
});

test('空白文档成功识别后重复预览不会再次调用OCR或收费', async t => {
  let requests = 0;
  t.mock.method(undici, 'fetch', async () => { requests++; return Response.json({ id: 'ocr-blank', page_count: 1, pages: [{ index: 0, text: '', finish_reason: 'stop' }] }); });
  const conversation = await Conversation.create({ userId, title: '空白页' });
  const file = await storage.createStoredFile({ userId, input: Buffer.from('%PDF-blank'), originalName: 'blank.pdf', extension: 'pdf', mimeType: 'application/pdf', category: 'document', kind: 'chat', ownerType: 'conversation', ownerId: String(conversation._id) });
  const scope = { userId, fileId: file.fileId, conversationId: String(conversation._id) };
  assert.equal((await readProjectDocument(scope)).chunks.length, 0);
  assert.equal((await readProjectDocument(scope)).chunks.length, 0);
  assert.equal(requests, 1);
  assert.equal(await Transaction.countDocuments({ userId, feature: 'deepseek_ocr', 'usage.fileId': file.fileId }), 1);
  await storage.deleteStoredFileDocument(file);
});

test('对话朗读保存真实音频、精确记录汉字字符，重复操作不再调用服务', async t => {
  let count = 0;
  t.mock.method(undici, 'fetch', async (url, init) => {
    assert.equal(String(url), 'https://api.deepseek.com/v1/tools/tts'); assert.equal(JSON.parse(init.body).voice_id, 'stella'); count++;
    return new Response(wav(), { headers: { 'content-type': 'audio/wav' } });
  });
  const input = { userId, body: { text: '你好' }, clientOperationId: crypto.randomUUID() };
  const result = await voice.generateDeepSeekSpeech(input);
  assert.equal(result.data.success, true); assert.ok(result.data.audioUrl.startsWith('/api/files/'));
  assert.deepEqual(await storage.readStoredFileBuffer(await storage.findOwnedStoredFile({ userId, fileId: result.data.generation.audioFileId })), wav());
  assert.equal(result.data.billing.actualCostCny, 0.0006);
  await assert.rejects(voice.generateDeepSeekSpeech(input), error => error.statusCode === 409); assert.equal(count, 1);
});

test('录音转换为DeepSeek接受的WAV，识别按实际秒数计费', async t => {
  const normalized = await normalizeRecording(new File([wav()], 'recording'));
  assert.equal(normalized.name, 'recording.wav'); assert.equal(normalized.type, 'audio/wav');
  await assert.rejects(normalizeRecording(new File(['invalid'], 'recording')), /无法读取/);
  t.mock.method(undici, 'fetch', async (url, init) => { assert.equal(String(url), 'https://api.deepseek.com/v1/tools/asr'); assert.equal(init.body.get('file').name, 'recording.wav'); return Response.json({ request_id: 'asr-test', text: '识别结果', duration_ms: 3200 }); });
  const result = await voice.recognizeDeepSeekSpeech({ userId, file: normalized, clientOperationId: crypto.randomUUID() });
  assert.equal(result.text, '识别结果'); assert.ok(Math.abs(result.billing.actualCostCny - 4 * 0.39 / 3600) < 1e-12);
});

test('真实Chromium的无容器时长WebM录音可以转换，超过两分钟的音频明确拒绝', async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  try {
    const page = await browser.newPage();
    const bytes = await page.evaluate(async () => {
      const context = new AudioContext(); await context.resume();
      const source = context.createOscillator(), destination = context.createMediaStreamDestination(); source.connect(destination); source.start();
      const recorder = new MediaRecorder(destination.stream), parts = [];
      recorder.ondataavailable = event => parts.push(event.data);
      const stopped = new Promise(resolve => { recorder.onstop = resolve; });
      recorder.start(1000); await new Promise(resolve => setTimeout(resolve, 1200)); recorder.stop(); await stopped;
      const data = Array.from(new Uint8Array(await new Blob(parts).arrayBuffer()));
      source.stop(); destination.stream.getTracks().forEach(track => track.stop()); await context.close();
      return data;
    });
    const converted = await normalizeRecording(new File([new Uint8Array(bytes)], 'recording', { type: 'audio/webm' }));
    assert.equal(converted.type, 'audio/wav'); assert.ok(converted.size > 10000);
    await assert.rejects(normalizeRecording(new File([wav(121)], 'long.wav')), /2 分钟/);
  } finally { await browser.close(); }
});

test('公开对话API将文档送入DeepSeek并保存在用户消息中', async t => {
  globalThis.AsyncLocalStorage = AsyncLocalStorage;
  const { workAsyncStorage } = await import('next/dist/server/app-render/work-async-storage.external.js');
  const { workUnitAsyncStorage } = await import('next/dist/server/app-render/work-unit-async-storage.external.js');
  const { RequestCookies } = await import('next/dist/server/web/spec-extension/cookies.js');
  const { default: Session } = await import('../../models/Session.js');
  const { POST } = await import('../../app/api/chat/route.js');
  const token = crypto.randomBytes(32).toString('base64url');
  await Session.create({ userId, tokenHash: crypto.createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 60000) });
  const file = await storage.createStoredFile({ userId, input: Buffer.from('对话附件'), originalName: 'chat.md', extension: 'md', mimeType: 'text/markdown', category: 'document', kind: 'chat', ownerType: 'temporary' });
  let sent;
  t.mock.method(undici, 'fetch', async (url, init) => {
    if (init.method === 'DELETE') return Response.json({ deleted: true });
    if (String(url).endsWith('/files')) return Response.json({ id: 'file-api-chat', purpose: 'user_data' });
    sent = JSON.parse(init.body);
    const response = { id: 'chat-response', created_at: 1792720800, status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '已经阅读附件', annotations: [] }] }], usage: { input_tokens: 100, output_tokens: 10, input_tokens_details: { cached_tokens: 0 } } };
    return new Response(`event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"已经阅读附件"}\n\nevent: response.completed\ndata: ${JSON.stringify({ type: 'response.completed', response })}\n\n`, { headers: { 'content-type': 'text/event-stream' } });
  });
  const headers = new Headers({ cookie: `token=${token}`, 'content-type': 'application/json' });
  const request = new Request('http://localhost/api/chat', { method: 'POST', headers, body: JSON.stringify({ prompt: '请分析附件', history: [], billingOperationId: crypto.randomUUID(), config: { attachments: [storage.serializeStoredFile(file)], webSearch: { enabled: false } } }) });
  const response = await workAsyncStorage.run({ route: '/api/chat' }, () => workUnitAsyncStorage.run({ type: 'request', phase: 'render', cookies: new RequestCookies(headers) }, () => POST(request)));
  const body = await response.text();
  assert.equal(response.status, 200, body);
  assert.ok(sent.input.some(item => Array.isArray(item.content) && item.content.some(part => part.type === 'input_file' && part.file_id === 'file-api-chat')), body);
  const conversation = await Conversation.findOne({ userId, 'messages.parts.fileData.fileId': file.fileId }).lean();
  assert.ok(conversation, '原始文档附件应保存到消息');
  await storage.deleteStoredFileDocument(await StoredFile.findById(file._id));
});
