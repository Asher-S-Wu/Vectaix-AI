import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import test from 'node:test';
import mongoose from 'mongoose';
import { setupTestDb } from './helpers/db.mjs';
import { PNG } from './helpers/api.mjs';

await setupTestDb({ storage: true });
const { default: Conversation } = await import('../models/Conversation.js');
const { default: StoredFile } = await import('../models/StoredFile.js');
const { default: TaskApproval } = await import('../models/TaskApproval.js');
const { default: WorkbenchTask } = await import('../models/WorkbenchTask.js');
const { default: UserConnection } = await import('../models/UserConnection.js');
const { default: UserSettings } = await import('../models/UserSettings.js');
const { default: BrowserSession } = await import('../models/BrowserSession.js');
const { createStoredFile } = await import('../lib/server/storage/service.js');
const { registerIntegrationFile } = await import('../lib/server/integrations/artifacts.js');
const { readProjectDocument } = await import('../lib/server/workbench/documents.js');
const { registerIntegrationTools } = await import('../lib/server/integrations/tools.js');
const { decideApproval, withApproval, recoverApprovals, readApprovalSnapshot } = await import('../lib/server/workbench/approvals.js');
const { credentials, ownedConnection, createConnection, serializeConnection } = await import('../lib/server/integrations/connections.js');
const { browserAction, acquireBrowser, browserStatus, closeBrowser, prepareBrowserAction } = await import('../lib/server/browser/service.js');
const { startPublicProxy } = await import('../lib/server/browser/proxy.js');
await TaskApproval.init();

const id = () => new mongoose.Types.ObjectId();
const makeTask = () => WorkbenchTask.create({ userId: id(), conversationId: id(), requestId: String(id()), fingerprint: 'fp', userMessageId: 'u', modelMessageId: 'm', model: 'test', status: 'running' });
async function waitApproval(taskId) {
  let item; while (!item) { await new Promise(r => setTimeout(r, 20)); item = await TaskApproval.findOne({ taskId }).lean(); } return item;
}

test('审批唯一决议/不可变参数与快照、连接凭据隔离、MCP 停用及外部文件/真实图片类型登记', async () => {
  const t1 = await makeTask();
  const a1 = await TaskApproval.create({ userId: t1.userId, taskId: t1._id, tool: 'write', callId: 'a', arguments: { path: 'approved.txt' }, expiresAt: new Date(Date.now() + 60000) });
  await assert.rejects(() => decideApproval(String(id()), String(t1._id), String(a1._id), 'approved'));
  await decideApproval(String(t1.userId), String(t1._id), String(a1._id), 'approved');
  await assert.rejects(() => decideApproval(String(t1.userId), String(t1._id), String(a1._id), 'approved'));

  const t2 = await makeTask(), args = { path: 'allowed.txt' }; let executions = 0, captured;
  const run = withApproval({ task: t2, tool: 'write', args, callId: 'b', assertActive: async () => {} }, async v => { executions++; captured = v; return 'done'; });
  const a2 = await waitApproval(t2._id);
  args.path = 'mutated.txt'; await TaskApproval.updateOne({ _id: a2._id }, { $set: { arguments: { path: 'injected.txt' } } });
  await decideApproval(String(t2.userId), String(t2._id), String(a2._id), 'approved');
  assert.deepEqual([await run, executions, captured, (await TaskApproval.findById(a2._id)).status], ['done', 1, { path: 'allowed.txt' }, 'completed']);

  const uid = id(), tid = id();
  const exp = await TaskApproval.create({ userId: uid, taskId: tid, tool: 'del', callId: 'c', arguments: {}, expiresAt: new Date(Date.now() - 1) });
  await assert.rejects(() => decideApproval(String(uid), String(tid), String(exp._id), 'approved'));
  const pend = await TaskApproval.create({ userId: uid, taskId: tid, tool: 'del', callId: 'd', arguments: {}, expiresAt: new Date(Date.now() + 60000) });
  await recoverApprovals(); assert.equal((await TaskApproval.findById(pend._id)).status, 'unknown');

  const t3 = await makeTask(), input = Buffer.from('approved content'); let submitted;
  const running = withApproval({ task: t3, tool: 'upload', args: { fileId: 'src' }, callId: 'snap', reviewFile: { input, name: 'review.txt', mimeType: 'text/plain' }, assertActive: async () => {} }, async (_a, { snapshotPath }) => { submitted = await readFile(snapshotPath); return 'ok'; });
  const a3 = await waitApproval(t3._id); input.fill(0);
  const rev = await readApprovalSnapshot(String(t3.userId), String(t3._id), String(a3._id));
  assert.deepEqual([rev.input.toString(), rev.name], ['approved content', 'review.txt']);
  await assert.rejects(() => readApprovalSnapshot(String(id()), String(t3._id), String(a3._id)));
  await decideApproval(String(t3.userId), String(t3._id), String(a3._id), 'approved'); await running;
  assert.equal(submitted.toString(), 'approved content');
  await assert.rejects(() => readApprovalSnapshot(String(t3.userId), String(t3._id), String(a3._id)));

  const conn = await createConnection(uid, { name: 'test', kind: 'mcp', config: { url: 'https://1.1.1.1/mcp', authType: 'apiKey' }, credentials: { apiKey: 'private-key' } });
  const def = await UserConnection.findById(conn._id).lean(), owned = await ownedConnection(String(uid), String(conn._id), { secrets: true });
  assert.deepEqual([def.secret, JSON.stringify(serializeConnection(def)).includes('private-key'), credentials(owned).apiKey], [undefined, false, 'private-key']);
  await assert.rejects(() => ownedConnection(String(id()), String(conn._id), { secrets: true }));
  assert.throws(() => credentials({ ...owned, userId: id() }));

  const t4 = await makeTask(); await UserSettings.create({ userId: t4.userId, permissions: { externalTools: true } });
  const mcp = await UserConnection.create({ userId: t4.userId, name: 'readers', kind: 'mcp', config: { url: 'https://fixture.invalid/mcp', authType: 'none' }, resources: [{ uri: 'fixture://report' }], prompts: [{ name: 'report' }] });
  const entries = []; await registerIntegrationTools({ registry: { add: e => entries.push(e) }, task: t4, assertActive: async () => {} });
  const rTool = entries.find(e => e.definition.name.endsWith('_resource')), pTool = entries.find(e => e.definition.name.endsWith('_prompt'));
  for (const patch of [{ enabled: false }, { enabled: true, resources: [], prompts: [] }]) {
    await UserConnection.updateOne({ _id: mcp._id }, { $set: patch });
    await assert.rejects(rTool.execute({ uri: 'fixture://report' }), /已停用/);
    await assert.rejects(pTool.execute({ name: 'report' }), /已停用/);
  }

  const t5 = await makeTask(); await Conversation.create({ _id: t5.conversationId, userId: t5.userId, title: 'import' });
  const buf = Buffer.from('Imported external document content');
  const f = await createStoredFile({ userId: t5.userId, input: buf, originalName: 'source.txt', mimeType: 'text/plain', extension: 'txt', category: 'document', kind: 'task-artifact', ownerType: 'task', ownerId: String(t5._id) });
  await registerIntegrationFile({ userId: t5.userId, task: t5, file: f, input: buf });
  assert.equal((await WorkbenchTask.findById(t5._id).lean()).artifacts[0].fileId, f.fileId);
  assert.match(JSON.stringify((await readProjectDocument({ userId: String(t5.userId), conversationId: String(t5.conversationId), fileId: f.fileId })).chunks), /Imported external/);

  const img = await createStoredFile({ userId: uid, input: PNG, originalName: 'ext.png', mimeType: 'application/octet-stream', extension: 'png', category: 'document', kind: 'library', ownerType: 'library' });
  const reg = await registerIntegrationFile({ userId: uid, file: img }), saved = await StoredFile.findOne({ userId: uid, fileId: img.fileId });
  assert.deepEqual([reg.category, reg.mimeType, saved.category, saved.mimeType], ['image', 'image/png', 'image', 'image/png']);
  const bad = await createStoredFile({ userId: uid, input: Buffer.from('not a png'), originalName: 'bad.png', mimeType: 'application/octet-stream', extension: 'png', category: 'document', kind: 'library', ownerType: 'library' });
  await assert.rejects(() => registerIntegrationFile({ userId: uid, file: bad }), /文件内容与扩展名/);
});

test('浏览器代理阻断内网、并发复用、保存失败恢复、标签/队列/交接、冻结校验与取消中断', async () => {
  const userId = String(id()), other = String(id());
  try {
    const proxy = await startPublicProxy();
    try {
      const st = await new Promise((res, rej) => { const r = http.request(proxy.url, { path: 'http://127.0.0.1:22/' }, rsp => { rsp.resume(); res(rsp.statusCode); }); r.on('error', rej); r.end(); });
      const tun = await new Promise((res, rej) => { const r = http.request(proxy.url, { method: 'CONNECT', path: '127.0.0.1:443' }); r.on('connect', (rsp, sock) => { sock.destroy(); res(rsp.statusCode); }); r.on('error', rej); r.end(); });
      assert.deepEqual([st, tun], [403, 403]);
    } finally { await proxy.close(); }

    const [s1, s2] = await Promise.all([acquireBrowser(userId, 'p'), acquireBrowser(userId, 'p')]);
    assert.ok(s1 === s2 && s2.pages.size === 1 && s2.context); await closeBrowser(userId, { revoke: true });

    const fSess = await acquireBrowser(userId, 'fail'), br = fSess.context.browser();
    fSess.context.storageState = async () => { throw new Error('session write failed'); };
    await assert.rejects(closeBrowser(userId), /session write failed/);
    assert.deepEqual([browserStatus(userId).active, br.isConnected(), (await acquireBrowser(other, 'next')).pages.size], [false, false, 1]);
    await closeBrowser(other, { revoke: true });

    const view = await browserAction({ userId, action: { action: 'observe' }, manual: true });
    assert.match(view.screenshot, /^data:image\/jpeg;base64,/);
    assert.deepEqual([browserStatus(userId).tabs.length, browserStatus(other).tabs.length, browserStatus(other).busy], [1, 0, true]);
    await browserAction({ userId, action: { action: 'new_tab' }, manual: true }); await browserAction({ userId, action: { action: 'new_tab' }, manual: true });
    await assert.rejects(() => browserAction({ userId, action: { action: 'new_tab' }, manual: true }), /最多/);
    await assert.rejects(() => browserAction({ userId, action: { action: 'navigate', url: 'http://localhost/' }, manual: true }), /内部网络/);
    const qCtrl = new AbortController(), q = acquireBrowser(other, 't2', qCtrl.signal); setTimeout(() => qCtrl.abort(), 100);
    await assert.rejects(() => q); assert.equal(browserStatus(other).queued, 0);
    await closeBrowser(userId); assert.ok((await BrowserSession.findOne({ userId }).select('+storageState').lean()).storageState.data && !browserStatus(other).busy);
    await closeBrowser(userId, { revoke: true }); assert.equal(await BrowserSession.countDocuments({ userId }), 0);

    await browserAction({ userId, action: { action: 'new_tab' }, manual: true });
    const waiting = acquireBrowser(userId, 'queued-task', AbortSignal.timeout(3000));
    await browserAction({ userId, action: { action: 'resume' }, manual: true });
    const handed = await waiting; assert.deepEqual([handed.taskId, handed.manual, handed.pages.size], ['queued-task', false, 1]);
    await closeBrowser(userId, { revoke: true });

    const frSess = await acquireBrowser(userId, 'fr'), page = frSess.context.pages()[0];
    await page.setContent('<form><input name="destination" value="approved"><button type="button">Submit</button></form>');
    await browserAction({ userId, taskId: 'fr', action: { action: 'observe' } });
    const act = { action: 'click', element: 1 }, frozen = await prepareBrowserAction({ userId, taskId: 'fr', action: act });
    await page.locator('input').fill('changed');
    await assert.rejects(() => browserAction({ userId, taskId: 'fr', action: act, frozen }), e => e.code === 'APPROVAL_TARGET_CHANGED' && e.stopTask === true);
    await frozen.target.dispose(); await closeBrowser(userId, { revoke: true });

    const aSess = await acquireBrowser(userId, 'ab'); await aSess.context.pages()[0].setContent('<button disabled>Waiting</button>');
    await browserAction({ userId, taskId: 'ab', action: { action: 'observe' } });
    const aCtrl = new AbortController(), t0 = Date.now(), pending = browserAction({ userId, taskId: 'ab', action: { action: 'click', element: 0 }, signal: aCtrl.signal });
    setTimeout(() => aCtrl.abort(), 50);
    await assert.rejects(() => pending); await closeBrowser(userId, { taskId: 'ab' });
    assert.ok(Date.now() - t0 < 2000 && !browserStatus(userId).active);
  } finally { await closeBrowser(userId, { revoke: true }); await closeBrowser(other, { revoke: true }); }
});
