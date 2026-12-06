import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import { setupTestDb } from './helpers/db.mjs';
import { deferred } from './helpers/api.mjs';
import { createSandboxSession } from '../lib/server/sandbox/runtime.js';

await setupTestDb({ storage: true });
const { registerSandboxTools } = await import('../lib/server/sandbox/tools.js');
const { encryptSecret } = await import('../lib/server/security/secrets.mjs');
const { createStoredFile, readStoredFileBuffer } = await import('../lib/server/storage/service.js');
const { readProjectDocument } = await import('../lib/server/workbench/documents.js');
const { publishInstalledSkills } = await import('../lib/server/skills/service.js');
const { default: PlatformSettings } = await import('../models/PlatformSettings.js');
const { default: WorkbenchTask } = await import('../models/WorkbenchTask.js');
const { default: WorkbenchSkill } = await import('../models/WorkbenchSkill.js');
const { default: Conversation } = await import('../models/Conversation.js');
const { default: StoredFile } = await import('../models/StoredFile.js');

const sbConfig = { apiKey: 'fixture-token', environmentId: '11111111-2222-4333-8444-555555555555', cpu: 1, memoryGB: 2, timeoutSeconds: 120, setupCommand: '' };
const makeRemote = () => {
  const files = new Map(), executions = []; let destroyed = 0;
  const sandbox = {
    files: { write: async (p, d) => { files.set(p, Buffer.from(d)); }, read: async p => files.get(p), stat: async p => ({ size: files.get(p).length, isDir: false }) },
    exec: async (command, options) => { executions.push({ command, options }); files.set('/home/user/work/result.txt', Buffer.from(`step ${executions.length}`)); return { exitCode: 0, stdout: `step ${executions.length}\n`, stderr: '', timedOut: false, truncated: false }; },
    destroy: async () => { destroyed++; },
  };
  const tpl = { withPackages() { return this; }, run() { return this; }, withEnv() { return this; } };
  return { files, executions, sandbox, get destroyed() { return destroyed; }, SandboxClass: { template: () => tpl, create: async () => sandbox } };
};
const taskFixture = async () => {
  const userId = new mongoose.Types.ObjectId(), conv = await Conversation.create({ userId, title: '沙盒任务' });
  return WorkbenchTask.create({ userId, conversationId: conv._id, requestId: crypto.randomUUID(), fingerprint: 'sandbox', userMessageId: 'u', modelMessageId: 'm', model: 'test-model', status: 'running' });
};
const sessionFixture = () => {
  const files = new Map(); let closed = 0;
  return { files, get closed() { return closed; }, writeFiles: async list => { for (const f of list) files.set(f.path, Buffer.from(f.data)); }, statFile: async p => ({ size: files.get(p).length, type: 'file' }), readFile: async p => files.get(p), close: async () => { closed++; } };
};

test('沙盒运行时会话共享/幂等销毁/创建期取消与停用/Python/技能脚本工具集成', async () => {
  const r1 = makeRemote(), sess = await createSandboxSession({ config: sbConfig }, { SandboxClass: r1.SandboxClass });
  await sess.writeFiles([{ path: '/home/user/work/data.csv', data: Buffer.from('value\n5\n') }]);
  assert.equal((await sess.runPython('print("first step")')).stdout, 'step 1\n');
  assert.ok([...r1.files].some(([f, d]) => f.endsWith('.py') && d.toString() === 'print("first step")'));
  assert.equal((await sess.runScript({ path: '/home/user/skills/report/scripts/run.py', args: ['--title', "User's report"], cwd: '/home/user/skills/report' })).stdout, 'step 2\n');
  assert.deepEqual([r1.files.get('/home/user/work/data.csv').toString(), (await sess.readFile('/home/user/work/result.txt')).toString(), await sess.statFile('/home/user/work/result.txt'), r1.executions.length, r1.executions[1].options.timeoutSec], ['value\n5\n', 'step 2', { size: 6, type: 'file' }, 2, 120]);
  await Promise.all([sess.close(), sess.close()]); assert.equal(r1.destroyed, 1);

  const r2 = makeRemote(), ctrl = new AbortController(), hold = deferred(), reason = new Error('task stopped');
  r2.SandboxClass.create = () => hold.promise;
  const rej = assert.rejects(createSandboxSession({ config: sbConfig, signal: ctrl.signal }, { SandboxClass: r2.SandboxClass }), e => e === reason);
  ctrl.abort(reason); hold.resolve(r2.sandbox); await rej;
  assert.deepEqual([r2.destroyed, r2.executions.length], [1, 0]);

  await PlatformSettings.updateOne({ _id: 'platform' }, { $set: { sandboxConfig: { enabled: false } } }, { upsert: true });
  const offTools = [];
  await (await registerSandboxTools({ registry: { add: v => offTools.push(v) }, task: await taskFixture(), assertActive: async () => {} }, { createSession: () => assert.fail('disabled') }))();
  assert.equal(offTools.length, 0);

  await PlatformSettings.updateOne({ _id: 'platform' }, { $set: { sandboxConfig: { enabled: true, environmentId: sbConfig.environmentId, timeoutSeconds: 120, cpu: 1, memoryGB: 1, setupCommand: '', encryptedApiKey: encryptSecret('fixture-secret', 'platform:sandbox') } } });
  const t1 = await taskFixture(), src = await createStoredFile({ userId: String(t1.userId), input: Buffer.from('value\n2\n3\n'), originalName: 'data.csv', extension: 'csv', mimeType: 'text/csv', category: 'document', kind: 'chat', ownerType: 'conversation', ownerId: String(t1.conversationId) });
  const sb1 = sessionFixture(), tools1 = new Map(); let created = 0, steps = 0;
  sb1.runPython = async () => {
    steps++; assert.match(sb1.files.get('/home/user/work/data.csv').toString(), /2\n3/);
    if (steps === 1) { sb1.files.set('/home/user/work/total.json', Buffer.from('{"total":5}')); return { stdout: '5\n', stderr: '', exitCode: 0 }; }
    assert.equal(JSON.parse(sb1.files.get('/home/user/work/total.json')).total, 5);
    sb1.files.set('/home/user/work/result.txt', Buffer.from('总计：5')); return { stdout: 'saved\n', stderr: '', exitCode: 0 };
  };
  const c1 = await registerSandboxTools({ registry: { add: i => tools1.set(i.definition.name, i) }, task: t1, assertActive: async () => {} }, { createSession: async () => { created++; return sb1; } });
  try {
    assert.equal((await tools1.get('run_python').execute({ code: 'calc', files: [{ fileId: src.fileId, path: 'data.csv' }], outputs: [] })).stdout, '5\n');
    const out = await tools1.get('run_python').execute({ code: 'export', files: [], outputs: ['result.txt'] });
    const saved = await StoredFile.findOne({ fileId: out.files[0].fileId });
    assert.deepEqual([created, out.files[0].name, (await readStoredFileBuffer(saved)).toString(), (await WorkbenchTask.findById(t1._id)).artifacts[0].fileId], [1, 'result.txt', '总计：5', saved.fileId]);
    assert.match(JSON.stringify((await readProjectDocument({ userId: String(t1.userId), conversationId: String(t1.conversationId), fileId: saved.fileId })).chunks), /总计：5/);
  } finally { await c1(); }
  assert.equal(sb1.closed, 1);

  const t2 = await taskFixture();
  await publishInstalledSkills('https://github.com/example/sandbox-fixture', [{ slug: 'report-fixture', files: new Map([['SKILL.md', Buffer.from('---\nname: Report fixture\ndescription: Build a report\n---\nRun.')], ['scripts/report.py', Buffer.from('print("r")')], ['data/reference.txt', Buffer.from('reference material')]]) }]);
  const skill = await WorkbenchSkill.findOne({ slug: 'report-fixture' }), sb2 = sessionFixture(), tools2 = new Map(); let runs = 0;
  sb2.runScript = async ({ path: sp, args, cwd }) => {
    runs++; assert.deepEqual([sp, sb2.files.get(`${cwd}/data/reference.txt`).toString(), args], [`${cwd}/scripts/report.py`, 'reference material', ['--title', "User's report"]]);
    if (runs === 1) return { stdout: '', stderr: 'Please correct the title format', exitCode: 1 };
    sb2.files.set('/home/user/work/report.txt', Buffer.from("User's report")); return { stdout: 'done', stderr: '', exitCode: 0 };
  };
  const c2 = await registerSandboxTools({ registry: { add: i => tools2.set(i.definition.name, i) }, task: t2, assertActive: async () => {} }, { createSession: async () => sb2 });
  const args = { skillId: String(skill._id), path: 'scripts/report.py', args: ['--title', "User's report"], files: [], outputs: ['report.txt'] };
  try {
    const fail = await tools2.get('run_skill_script').execute(args);
    assert.ok(fail.exitCode === 1 && /correct the title/.test(fail.stderr) && fail.files.length === 0);
    const ok = await tools2.get('run_skill_script').execute(args);
    assert.deepEqual([ok.files[0].name, (await WorkbenchTask.findById(t2._id)).artifacts.length], ['report.txt', 1]);
  } finally { await c2(); }
  assert.equal(sb2.closed, 1);
});
