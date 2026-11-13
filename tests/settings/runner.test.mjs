import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { mkdtemp, rm } from 'node:fs/promises';
import dns from 'node:dns/promises';
import { syncBuiltinESMExports } from 'node:module';
import undici from 'undici';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

function completedResponse(index, output, text) {
  const response = { id: `response-${index}`, status: 'completed', created_at: 1792720800, output, usage: { input_tokens: 1000, output_tokens: 200, input_tokens_details: { cached_tokens: 100 } } };
  if (index === 0) response.title = '资料核对';
  const native = { type: 'web_search_call', id: 'native-search', status: 'completed', kind: 'deep_search', action: { type: 'search', queries: ['资料核对'], sources: [{ type: 'url', url: 'https://example.com/source', title: '真实来源' }] } };
  if (index === 5) { response.output = [native, ...output]; response.usage.server_tool_use = { tool_search: 2, tool_fetch: 1, tool_image_search: 0 }; }
  const events = [...(index === 5 ? [{ type: 'response.output_item.added', output_index: 0, item: { ...native, status: 'in_progress' } }, { type: 'response.output_item.done', output_index: 0, item: native }] : []), ...(text ? [{ type: 'response.output_text.delta', delta: text }] : []), ...(index === 5 ? [{ type: 'response.output_text.annotation.added', annotation: { type: 'url_citation', url: 'https://example.com/source', title: '真实来源', start_index: 0, end_index: 5 } }] : []), { type: 'response.completed', response }];
  return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
}
const functionCall = (id, name, args) => ({ type: 'function_call', id: `function-${id}`, call_id: id, name, arguments: JSON.stringify(args) });
const reply = (id, text) => ({ type: 'message', id: `message-${id}`, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] });

test('真实任务队列完成计划、只读子助手与交付，六次模型请求分别结算并同步对话', { timeout: 30000 }, async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'vrelay-runner-'));
  const database = await MongoMemoryServer.create();
  process.env.MONGO_URI = database.getUri();
  process.env.STORAGE_ROOT = directory;
  process.env.APP_SECRETS_KEY = Buffer.alloc(32, 4).toString('base64');
  const requests = [], lookedUp = [];
  t.mock.method(dns, 'lookup', async hostname => {
    assert.equal(hostname, 'api.deepseek.com', '仅允许固定模型测试地址');
    lookedUp.push(hostname);
    return [{ address: '93.184.216.34', family: 4 }];
  });
  syncBuiltinESMExports();
  const planned = [{ id: 'research', title: '核对对话资料', status: 'in_progress' }, { id: 'delivery', title: '汇总核对结果', status: 'pending' }];
  const finished = planned.map(step => ({ ...step, status: 'completed' }));
  const childAnswer = '子助手调查：当前对话没有附件。';
  const finalAnswer = '已核对当前对话资料，本次对话没有附件。';
  t.mock.method(undici, 'fetch', async (url, init) => {
    assert.equal(String(url), 'https://api.deepseek.com/responses', '测试中所有HTTP均在此截获');
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer runner-test-key');
    const body = JSON.parse(init.body), index = requests.length;
    requests.push(body);
    assert.equal(body.model, 'deepseek-flash');
    switch (index) {
      case 0: return completedResponse(index, [functionCall('plan-start', 'update_plan', { steps: planned })]);
      case 1: return completedResponse(index, [functionCall('delegate', 'delegate_research', { goal: '列出当前对话资料，确认附件数量。' })]);
      case 2: return completedResponse(index, [functionCall('child-list', 'list_documents', {})]);
      case 3: return completedResponse(index, [reply(index, childAnswer)], childAnswer);
      case 4: return completedResponse(index, [functionCall('plan-finish', 'update_plan', { steps: finished })]);
      case 5: return completedResponse(index, [reply(index, finalAnswer)], finalAnswer);
      default: throw new Error('出现了预期之外的模型请求');
    }
  });
  const { default: dbConnect } = await import('../../lib/db.js');
  const { default: User } = await import('../../models/User.js');
  const { default: Task } = await import('../../models/WorkbenchTask.js');
  const { default: Event } = await import('../../models/WorkbenchTaskEvent.js');
  const { default: Conversation } = await import('../../models/Conversation.js');
  const { default: Transaction, ensureCreditTransactionIndexes } = await import('../../models/CreditTransaction.js');
  const { saveAdminModelSettings } = await import('../../lib/server/models/service.js');
  const { DEFAULT_MODEL_SETTINGS } = await import('../../lib/server/models/config.js');
  const { createTask } = await import('../../lib/server/workbench/tasks.js');
  const state = globalThis.__vrelayWorkbench;
  try {
    await dbConnect();
    await ensureCreditTransactionIndexes();
    const user = await User.create({ email: 'runner@example.com', password: 'test-only' });
    await saveAdminModelSettings({ ...DEFAULT_MODEL_SETTINGS, apiKey: 'runner-test-key', }, user._id);
    const created = await createTask(String(user._id), { requestId: randomUUID(), prompt: '请安排子助手核对当前对话的资料，再汇总结果。', webSearch: { enabled: true } });
    const deadline = Date.now() + 15000;
    let task;
    do {
      await delay(30);
      task = await Task.findById(created.task._id).lean();
      if (['completed', 'failed', 'stopped', 'interrupted'].includes(task.status) && state.running.size === 0) break;
    } while (Date.now() < deadline);
    assert.equal(task.status, 'completed', task.error || '任务未在时限内完成');
    assert.equal(state.running.size, 0, '任务执行器已完成最终清理');
    assert.equal(requests.length, 6);
    assert.equal(lookedUp.length, 6, '每次模型请求均经过公开地址检查');
    assert.equal(task.output, finalAnswer);
    assert.equal(task.billingReviewRequired, false);
    assert.equal(task.activeOperationId, null);
    assert.deepEqual(task.plan.map(({ id, title, status }) => ({ id, title, status })), finished);

    const readonly = new Set(['list_documents', 'read_document', 'list_library', 'read_file', 'load_skill', 'read_skill_file', 'read_task_step', 'list_media', 'media_capabilities']);
    assert.ok(requests[0].tools.some(tool => tool.name === 'delegate_research'));
    assert.ok(requests[0].tools.some(tool => tool.type === 'deepseek_web_search'));
    assert.ok(requests[0].tools.some(tool => tool.type === 'deepseek_read_url'));
    for (const request of requests.slice(2, 4)) {
      assert.ok(request.tools.length > 0);
      assert.ok(request.tools.filter(tool => tool.type === 'function').every(tool => readonly.has(tool.name)), '子助手只获得只读工具');
      for (const name of ['update_plan', 'delegate_research', 'create_report', 'create_table', 'edit_file', 'generate_image', 'generate_speech']) assert.ok(!request.tools.some(tool => tool.name === name), `子助手无 ${name} 权限`);
      assert.match(request.instructions, /资料调查子助手/);
    }
    const childToolOutput = requests[3].input.find(item => item.type === 'function_call_output' && item.call_id === 'child-list');
    assert.ok(childToolOutput);
    assert.deepEqual(JSON.parse(childToolOutput.output), []);
    const delegatedResult = requests[4].input.find(item => item.type === 'function_call_output' && item.call_id === 'delegate');
    assert.deepEqual(JSON.parse(delegatedResult.output), { findings: childAnswer });
    assert.ok(!requests[4].input.some(item => item.type === 'function_call' && item.call_id === 'child-list'), '子助手原生上下文独立');

    const records = await Transaction.find({ userId: user._id }).sort({ createdAt: 1 }).lean();
    assert.equal(records.length, 6);
    assert.deepEqual(records.map(record => record.operationId), Array.from({ length: 6 }, (_, index) => `workbench:${task._id}:${index}`));
    assert.deepEqual(records.map(record => record.usage.pass), [0, 1, 2, 3, 4, 5]);
    assert.ok(records.every(record => record.status === 'settled' && record.model === 'deepseek-flash'));
    assert.ok(records.every(record => record.usage.inputTokens === 1000 && record.usage.outputTokens === 200));
    const totalCny = 0.035424;
    assert.ok(Math.abs(task.costCny - totalCny) < 1e-12);
    assert.ok(Math.abs(records.reduce((sum, record) => sum + record.actualCostCny, 0) - totalCny) < 1e-12);

    const events = await Event.find({ taskId: task._id }).sort({ seq: 1 }).lean();
    assert.deepEqual(events.filter(event => event.type === 'tool_start').map(event => event.data.tool), ['update_plan', 'delegate_research', 'list_documents', 'update_plan', 'deepseek_web_search']);
    assert.equal(events.filter(event => event.type === 'agent_start').length, 1);
    assert.equal(events.filter(event => event.type === 'agent_complete').length, 1);
    assert.equal(events.filter(event => event.type === 'billing').length, 6);
    assert.equal(events.at(-1).type, 'completed');
    const conversation = await Conversation.findById(task.conversationId).lean();
    const message = conversation.messages.find(item => item.id === task.modelMessageId);
    assert.equal(conversation.activeTaskId, null);
    assert.equal(conversation.title, '资料核对');
    assert.equal(message.citations[0].url, 'https://example.com/source');
    assert.equal(conversation.model, 'deepseek-flash');
    assert.equal(message.taskStatus, 'completed');
    assert.equal(message.content, finalAnswer);
    assert.equal(message.providerState.responses.model, 'deepseek-flash');
    assert.ok(!message.content.includes(childAnswer), '子助手输出由主助手汇总后展示');
    assert.ok(message.thinkingTimeline.some(step => step.eventType === 'agent_complete'));
    assert.ok(message.thinkingTimeline.every(step => step.status === 'done'));
  } finally {
    clearInterval(state.timer);
    for (const entry of state.running.values()) entry.controller.abort(new Error('测试结束'));
    const cleanupDeadline = Date.now() + 3000;
    while (state.running.size && Date.now() < cleanupDeadline) await delay(20);
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    await database.stop();
    await rm(directory, { recursive: true, force: true });
    t.mock.restoreAll();
    syncBuiltinESMExports();
    delete globalThis.__vrelayWorkbench;
  }
});
