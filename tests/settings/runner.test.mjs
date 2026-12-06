import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import undici from 'undici';
import { setupTestDb, mockDnsLookup } from '../helpers/db.mjs';
import { sseResponse, stopWorkbench } from '../helpers/api.mjs';

const lookedUp = [];
await setupTestDb({ storage: true });
mockDnsLookup('93.184.216.34', host => { assert.equal(host, 'api.deepseek.com', '仅允许固定模型测试地址'); lookedUp.push(host); });

const { default: User } = await import('../../models/User.js');
const { default: Project } = await import('../../models/WorkspaceProject.js');
const { default: Task } = await import('../../models/WorkbenchTask.js');
const { default: Event } = await import('../../models/WorkbenchTaskEvent.js');
const { default: Conversation } = await import('../../models/Conversation.js');
const { createStoredFile } = await import('../../lib/server/storage/service.js');
const { saveAdminModelSettings } = await import('../../lib/server/models/service.js');
const { DEFAULT_MODEL_SETTINGS } = await import('../../lib/server/models/config.js');
const { createTask } = await import('../../lib/server/workbench/tasks.js');

const fnCall = (id, name, args) => ({ type: 'function_call', id: `function-${id}`, call_id: id, name, arguments: JSON.stringify(args) });
const reply = (id, text) => ({ type: 'message', id: `message-${id}`, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] });
const completed = (idx, output, text, extra = {}) => sseResponse([
  ...(text ? [{ type: 'response.output_text.delta', delta: text }] : []),
  { type: 'response.completed', response: { id: `response-${idx}`, status: 'completed', output, ...extra } },
]);

async function waitTask(taskId) {
  const state = globalThis.__vectaixWorkbench;
  for (let i = 0; i < 500; i++) {
    await delay(25);
    const task = await Task.findById(taskId).lean();
    if (['completed', 'failed', 'stopped', 'interrupted'].includes(task.status) && (!state || state.running.size === 0)) return task;
  }
  return Task.findById(taskId).lean();
}

test('任务队列计划/只读子助手交付及大项目文档按需上传与子助手隔离', { timeout: 45000 }, async t => {
  const user = await User.create({ email: 'runner@example.com', password: 'test-only' });
  await saveAdminModelSettings({ ...DEFAULT_MODEL_SETTINGS, apiKey: 'runner-test-key' }, user._id);
  const requests = [];
  const planned = [{ id: 'research', title: '核对对话资料', status: 'in_progress' }, { id: 'delivery', title: '汇总核对结果', status: 'pending' }];
  const finished = planned.map(s => ({ ...s, status: 'completed' }));
  const childAnswer = '子助手调查：当前对话没有附件。', finalAnswer = '已核对当前对话资料，本次对话没有附件。';
  const turns = [
    () => completed(0, [fnCall('plan-start', 'update_plan', { steps: planned })], '', { title: '资料核对' }),
    () => completed(1, [fnCall('delegate', 'delegate_research', { goal: '列出当前对话资料，确认附件数量。' })]),
    () => completed(2, [fnCall('child-list', 'list_documents', {})]),
    () => completed(3, [reply(3, childAnswer)], childAnswer),
    () => completed(4, [fnCall('plan-finish', 'update_plan', { steps: finished })]),
    () => completed(5, [reply(5, finalAnswer)], finalAnswer),
  ];
  const fm = t.mock.method(undici, 'fetch', async (url, init) => {
    assert.deepEqual([String(url), new Headers(init.headers).get('authorization')], ['https://api.deepseek.com/responses', 'Bearer runner-test-key']);
    const body = JSON.parse(init.body), idx = requests.length;
    requests.push(body); assert.equal(body.model, 'deepseek-flash');
    return turns[idx]();
  });
  try {
    const c1 = await createTask(String(user._id), { requestId: randomUUID(), prompt: '请安排子助手核对当前对话的资料，再汇总结果。', webSearch: { enabled: true } });
    const t1 = await waitTask(c1.task._id);
    assert.deepEqual([t1.status, requests.length, lookedUp.length, t1.output, t1.plan.map(({ id, title, status }) => ({ id, title, status }))], ['completed', 6, 6, finalAnswer, finished]);
    const readonly = new Set(['deepseek_search', 'deepseek_fetch', 'list_documents', 'read_document', 'list_library', 'read_file', 'load_skill', 'read_skill_file', 'read_task_step', 'list_media', 'media_capabilities']);
    assert.ok(['delegate_research', 'deepseek_search', 'deepseek_fetch'].every(n => requests[0].tools.some(tl => tl.name === n)));
    for (const req of requests.slice(2, 4)) {
      assert.ok(req.tools.length > 0 && req.tools.filter(tl => tl.type === 'function').every(tl => readonly.has(tl.name)) && /资料调查子助手/.test(req.instructions));
      for (const f of ['update_plan', 'delegate_research', 'create_report', 'create_table', 'edit_file', 'generate_image', 'generate_speech']) assert.ok(!req.tools.some(tl => tl.name === f));
    }
    assert.deepEqual([JSON.parse(requests[3].input.find(i => i.type === 'function_call_output' && i.call_id === 'child-list').output), JSON.parse(requests[4].input.find(i => i.type === 'function_call_output' && i.call_id === 'delegate').output), requests[4].input.some(i => i.type === 'function_call' && i.call_id === 'child-list')], [[], { findings: childAnswer }, false]);
    const events = await Event.find({ taskId: t1._id }).sort({ seq: 1 }).lean();
    assert.deepEqual([events.filter(e => e.type === 'tool_start').map(e => e.data.tool), events.filter(e => e.type === 'agent_start').length, events.filter(e => e.type === 'agent_complete').length, events.filter(e => e.type === 'model').map(e => e.data.pass), events.at(-1).type], [['update_plan', 'delegate_research', 'list_documents', 'update_plan'], 1, 1, [0, 1, 2, 3, 4, 5], 'completed']);
    const conv = await Conversation.findById(t1.conversationId).lean(), msg = conv.messages.find(m => m.id === t1.modelMessageId);
    assert.deepEqual([conv.activeTaskId, conv.title, msg.citations.length, conv.model, msg.taskStatus, msg.content, msg.providerState.responses.model, msg.content.includes(childAnswer), msg.thinkingTimeline.some(s => s.eventType === 'agent_complete'), msg.thinkingTimeline.every(s => s.status === 'done')], [null, '资料核对', 0, 'deepseek-flash', 'completed', finalAnswer, 'deepseek-flash', false, true, true]);

    const project = await Project.create({ userId: user._id, name: '22份项目文档' });
    let selected;
    for (let n = 0; n < 22; n++) {
      const f = await createStoredFile({ userId: String(user._id), input: Buffer.from(`资料${n}`), originalName: `note${n}.md`, extension: 'md', mimeType: 'text/markdown', category: 'document', kind: 'project-document', ownerType: 'project', ownerId: String(project._id) });
      if (!selected) selected = f;
    }
    const reqs2 = []; let uploads = 0;
    fm.mock.mockImplementation(async (url, init) => {
      if (String(url).endsWith('/files')) return Response.json({ id: `file-api-${++uploads}`, purpose: 'user_data' });
      const idx = reqs2.length; reqs2.push(JSON.parse(init.body));
      const out = idx === 0 ? [fnCall('delegate', 'delegate_research', { goal: `阅读${selected.fileId}` })] : idx === 1 ? [fnCall('read', 'read_document', { fileId: selected.fileId })] : [reply(idx, idx === 2 ? '子助手读到' : '已汇总')];
      return completed(idx, out, idx === 2 ? '子助手读到' : idx === 3 ? '已汇总' : '');
    });
    const c2 = await createTask(String(user._id), { requestId: randomUUID(), prompt: '读取指定资料', projectId: String(project._id), webSearch: { enabled: true } });
    const t2 = await waitTask(c2.task._id);
    assert.deepEqual([t2.status, uploads, reqs2.length], ['completed', 1, 4]);
    for (const req of reqs2) assert.ok(req.tools.every(tl => tl.type === 'function') && ['deepseek_search', 'deepseek_fetch'].every(n => req.tools.some(tl => tl.name === n)));
    const fileIds = req => req.input.flatMap(i => Array.isArray(i.content) ? i.content.filter(p => p.type === 'input_file') : []);
    assert.deepEqual([fileIds(reqs2[0]).length, fileIds(reqs2[2])[0]?.file_id, fileIds(reqs2[3]).length], [0, 'file-api-1', 0]);
  } finally { await stopWorkbench(); }
});
