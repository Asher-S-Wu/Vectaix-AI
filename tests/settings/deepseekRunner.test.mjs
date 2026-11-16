import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import dns from 'node:dns/promises';
import { syncBuiltinESMExports } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import undici from 'undici';

test('大项目的文档按需上传，调查子助手在自己的下一轮收到文件内容', { timeout: 30000 }, async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'vrelay-ds-runner-'));
  const database = await MongoMemoryServer.create();
  process.env.MONGO_URI = database.getUri(); process.env.STORAGE_ROOT = directory;
  process.env.APP_SECRETS_KEY = Buffer.alloc(32, 31).toString('base64');
  t.mock.method(dns, 'lookup', async () => [{ address: '93.184.216.34', family: 4 }]); syncBuiltinESMExports();
  const { default: dbConnect } = await import('../../lib/db.js'); await dbConnect();
  const { default: User } = await import('../../models/User.js');
  const { default: Project } = await import('../../models/WorkspaceProject.js');
  const { default: Task } = await import('../../models/WorkbenchTask.js');
  const { createStoredFile } = await import('../../lib/server/storage/service.js');
  const { saveAdminModelSettings } = await import('../../lib/server/models/service.js');
  const { DEFAULT_MODEL_SETTINGS } = await import('../../lib/server/models/config.js');
  const { createTask } = await import('../../lib/server/workbench/tasks.js');
  const user = await User.create({ email: 'native-reader@example.test', password: 'test-only' });
  const project = await Project.create({ userId: user._id, name: '22份项目文档' });
  await saveAdminModelSettings({ ...DEFAULT_MODEL_SETTINGS, apiKey: 'runner-file-key' }, user._id);
  let selected;
  for (let n = 0; n < 22; n++) {
    const file = await createStoredFile({ userId: String(user._id), input: Buffer.from(`资料${n}`), originalName: `note${n}.md`, extension: 'md', mimeType: 'text/markdown', category: 'document', kind: 'project-document', ownerType: 'project', ownerId: String(project._id) });
    if (!selected) selected = file;
  }
  const requests = []; let uploads = 0;
  const call = (id, name, args) => ({ type: 'function_call', call_id: id, name, arguments: JSON.stringify(args) });
  const message = text => ({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] });
  t.mock.method(undici, 'fetch', async (url, init) => {
    if (String(url).endsWith('/files')) { uploads++; return Response.json({ id: `file-api-${uploads}`, purpose: 'user_data' }); }
    const body = JSON.parse(init.body), index = requests.length; requests.push(body);
    const output = index === 0 ? [call('delegate', 'delegate_research', { goal: `阅读资料编号${selected.fileId}并总结` })] : index === 1 ? [call('read', 'read_document', { fileId: selected.fileId })] : [message(index === 2 ? '子助手已经读到资料' : '已汇总资料')];
    const text = index === 2 ? '子助手已经读到资料' : index === 3 ? '已汇总资料' : '';
    const response = { id: `response-${index}`, status: 'completed', created_at: 1792720800, output, usage: { input_tokens: 100, output_tokens: 20, input_tokens_details: { cached_tokens: 0 } } };
    const events = [...(text ? [{ type: 'response.output_text.delta', delta: text }] : []), { type: 'response.completed', response }];
    return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
  });
  try {
    const created = await createTask(String(user._id), { requestId: randomUUID(), prompt: '请让调查子助手读取指定的那一份资料', projectId: String(project._id), webSearch: { enabled: true } });
    let task;
    for (let n = 0; n < 400; n++) { task = await Task.findById(created.task._id).lean(); if (!['queued', 'running'].includes(task.status)) break; await delay(25); }
    assert.equal(task.status, 'completed', task.error);
    assert.equal(uploads, 1, '项目其他21份资料不应自动上传或收费');
    assert.equal(requests.length, 4);
    for (const request of requests) {
      assert.ok(request.tools.some(tool => tool.type === 'function' && tool.name === 'deepseek_search'));
      assert.ok(request.tools.some(tool => tool.type === 'function' && tool.name === 'deepseek_fetch'));
      assert.ok(request.tools.every(tool => tool.type === 'function'), '父子助手统一使用直接调用DeepSeek的搜索工具');
    }
    const fileItems = request => request.input.flatMap(item => Array.isArray(item.content) ? item.content.filter(part => part.type === 'input_file') : []);
    assert.equal(fileItems(requests[0]).length, 0);
    assert.equal(fileItems(requests[2])[0]?.file_id, 'file-api-1', '子助手应在自己的下一轮拿到文件');
    assert.equal(fileItems(requests[3]).length, 0, '子助手的附件队列不应泄漏到父助手');
  } finally {
    const state = globalThis.__vectaixWorkbench;
    clearInterval(state?.timer); for (const entry of state?.running.values() || []) entry.controller.abort();
    for (let n = 0; state?.running.size && n < 100; n++) await delay(20);
    await mongoose.disconnect(); await database.stop();
    assert.ok(path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep));
    await rm(directory, { recursive: true, force: true });
    t.mock.restoreAll(); syncBuiltinESMExports(); delete globalThis.__vectaixWorkbench;
  }
});
