import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import mongoose from 'mongoose';
import { setupTestDb } from '../helpers/db.mjs';
import { PNG, deferred } from '../helpers/api.mjs';

await setupTestDb({ storage: true });
const { default: WorkbenchSkill } = await import('../../models/WorkbenchSkill.js');
const { default: SkillAsset } = await import('../../models/SkillAsset.js');
const { default: StoredFile } = await import('../../models/StoredFile.js');
const { default: FileFolder } = await import('../../models/FileFolder.js');
const { default: WorkspaceProject } = await import('../../models/WorkspaceProject.js');
const { default: Conversation } = await import('../../models/Conversation.js');
const { default: UserSettings } = await import('../../models/UserSettings.js');
const { default: BackupJob } = await import('../../models/BackupJob.js');
const { default: BackupSchedule } = await import('../../models/BackupSchedule.js');
const { default: WorkbenchTask } = await import('../../models/WorkbenchTask.js');
const { default: WorkbenchTaskEvent } = await import('../../models/WorkbenchTaskEvent.js');
const { default: User } = await import('../../models/User.js');
const skills = await import('../../lib/server/skills/service.js');
const { normalizeSkillSource, validateSkillSlug, runSkillsCli, readInstalledSkills, withSkillOperation } = await import('../../lib/server/skills/cli.js');
const files = await import('../../lib/server/files/service.js');
const backups = await import('../../lib/server/backups/service.js');
const catalog = await import('../../lib/server/workbench/catalog.js');
const settingsService = await import('../../lib/server/settings/service.js');
const { createStoredFile, readStoredFileBuffer } = await import('../../lib/server/storage/service.js');
const { updateConversationForUser, deleteConversationForUser } = await import('../../lib/server/conversations/service.js');
const { deleteProjectDocument, deleteConversationDocument } = await import('../../lib/server/workbench/documents.js');
const { saveAdminModelSettings } = await import('../../lib/server/models/service.js');
const { DEFAULT_MODEL_SETTINGS } = await import('../../lib/server/models/config.js');
const { createTaskTools } = await import('../../lib/server/workbench/tools.js');
const { createTask } = await import('../../lib/server/workbench/tasks.js');
const { deleteUserAndData } = await import('../../lib/server/users/deleteUser.js');
const { UserOperationLeaseError } = await import('../../lib/media/server/userOperationLeases.js');
const { createConnection } = await import('../../lib/server/integrations/connections.js');

const oid = () => String(new mongoose.Types.ObjectId());
const userId = oid(), other = oid();
const att = file => ({ fileData: { fileId: file.fileId, url: `/api/files/${file.fileId}` } });
const makeFile = (uid, ownerType, ownerId) => createStoredFile({ userId: uid, input: Buffer.from('referenced bytes'), originalName: 'shared.txt', mimeType: 'text/plain', extension: 'txt', category: 'document', kind: ownerType === 'project' ? 'project-document' : 'task-artifact', ownerType, ownerId });
await saveAdminModelSettings({ ...DEFAULT_MODEL_SETTINGS, displayName: '测试模型', apiKey: 'resource-test-only-key' }, userId);

test('文件库、设置并发锁、管理员技能、备份预览恢复定时锁与头像归属', async t => {
  const o1 = oid();
  const [ord, managed] = await files.uploadLibrary(o1, [new File(['ordinary'], 'ordinary.txt'), new File(['managed'], 'generated.txt')], null);
  await StoredFile.updateOne({ fileId: managed.fileId }, { $set: { ownerType: 'image-result' } });
  const l1 = await files.listLibrary(o1, null);
  assert.ok(l1.files.find(f => f.fileId === ord.fileId).deletionBlockedReason === null && /图片生成/.test(l1.files.find(f => f.fileId === managed.fileId).deletionBlockedReason));
  await assert.rejects(() => files.deleteLibraryFiles(o1, [ord.fileId, managed.fileId]), e => e.status === 409 && /generated.txt/.test(e.message));
  await assert.rejects(() => files.deleteLibraryFiles(other, [ord.fileId]), /不存在/);
  await files.deleteLibraryFiles(o1, [ord.fileId]);
  assert.deepEqual([await StoredFile.exists({ fileId: ord.fileId }), Boolean(await StoredFile.exists({ fileId: managed.fileId }))], [null, true]);

  const o2 = oid(), [f1, ref] = await files.uploadLibrary(o2, [new File(['a'], 'a.txt'), new File(['r'], 'reference.txt')], null);
  await Conversation.create({ userId: o2, title: '引用', messages: [{ role: 'user', content: `/api/files/${ref.fileId}` }] });
  assert.match((await files.listLibrary(o2, null)).files.find(f => f.fileId === ref.fileId).deletionBlockedReason, /仍被/);
  await assert.rejects(() => files.deleteLibraryFiles(o2, [f1.fileId, ref.fileId]), /reference.txt/);

  const o3 = oid(), [img] = await files.uploadLibrary(o3, [new File([PNG], 'image.png', { type: 'image/png' })], null);
  assert.equal((await files.updateFile(o3, img.fileId, { name: 'image.txt' })).editable, false);
  await assert.rejects(() => files.readText(o3, img.fileId), /文本文件/);
  await assert.rejects(() => files.updateFile(o3, img.fileId, { content: 'x' }), /文本文件/);
  assert.deepEqual([await readStoredFileBuffer(await files.requireFile(o3, img.fileId)), files.textFile({ category: 'document', mimeType: 'application/pdf', extension: 'pdf', originalName: 'a.txt' })], [PNG, false]);

  const folder = await FileFolder.create({ userId, name: '资料' }), child = await FileFolder.create({ userId, name: '子目录', parentId: folder._id });
  await assert.rejects(() => files.updateFolder(userId, String(folder._id), { parentId: String(child._id) }), /子文件夹/);
  const [txt] = await files.uploadLibrary(userId, [new File(['hello world'], 'hello.txt', { type: 'text/plain' })], String(folder._id));
  await assert.rejects(() => files.updateFile(other, txt.fileId, { name: 'stolen.txt' }), /不存在/);
  await files.updateFile(userId, txt.fileId, { name: 'edited.txt', content: '新的内容', folderId: null });
  assert.equal(await files.readText(userId, txt.fileId), '新的内容');
  const project = await WorkspaceProject.create({ userId, name: '测试项目' });
  const copied = await files.copyToProject(userId, txt.fileId, String(project._id));
  assert.ok(copied.fileId !== txt.fileId && copied.ownerId === String(project._id));

  await UserSettings.init();
  const o4 = oid();
  await Promise.all([settingsService.updateUserProfileSettings(o4, { nickname: '并发保存' }), settingsService.updateUserProfileSettings(o4, { chatSystemPrompt: '请注明来源' })]);
  const prompts = Array.from({ length: 6 }, (_, i) => ({ name: `提示 ${i}`, content: `内容 ${i}` }));
  await Promise.all(prompts.map(p => settingsService.addUserPrompt(o4, p)));
  const s4 = await UserSettings.findOne({ userId: o4 });
  assert.deepEqual([await UserSettings.countDocuments({ userId: o4 }), s4.nickname, s4.chatSystemPrompt, s4.systemPrompts.map(({ name, content }) => ({ name, content })).sort((a, b) => a.name.localeCompare(b.name))], [1, '并发保存', '请注明来源', prompts]);
  const o5 = oid(), firstP = await settingsService.addUserPrompt(o5, { name: '原有提示', content: '原有内容' }), stale = await UserSettings.findOne({ userId: o5 });
  await settingsService.addUserPrompt(o5, { name: '同时新增', content: '保留新内容' });
  const fm = t.mock.method(UserSettings, 'findOne', async () => stale);
  try { await assert.rejects(settingsService.deleteUserPrompt(o5, String(firstP.systemPrompts[0]._id)), mongoose.Error.VersionError); } finally { fm.mock.restore(); }
  assert.deepEqual((await UserSettings.findOne({ userId: o5 })).systemPrompts.map(p => p.name), ['原有提示', '同时新增']);

  const src = 'https://github.com/example/skills', pkg = new Map([['SKILL.md', Buffer.from('---\nname: document-review\ndescription: 整理资料\nlicense: MIT\n---\n工作步骤')], ['scripts/run.py', Buffer.from('print("ref")')]]);
  await skills.publishInstalledSkills(src, [{ slug: 'document-review', files: pkg }]);
  const skill = await WorkbenchSkill.findOne({ managed: true }), handlers = skills.createSkillToolHandlers({ enabledSkillIds: [String(skill._id)] });
  assert.deepEqual([skill.metadata.license, (await skills.skillAssets(String(skill._id)))[0].executable, (await handlers.read_skill_file({ skillId: String(skill._id), path: 'scripts/run.py' })).executable], ['MIT', true, false]);
  await assert.rejects(() => skills.createSkillToolHandlers({ enabledSkillIds: [] }).load_skill({ skillId: String(skill._id) }), /管理员启用/);
  await assert.rejects(() => skills.publishInstalledSkills('https://github.com/another/skills', [{ slug: 'document-review', files: pkg }]), /同名技能/);
  const oldRev = skill.revision; pkg.set('scripts/run.py', Buffer.from('updated ref'));
  await skills.publishInstalledSkills(src, [{ slug: 'document-review', files: pkg }]);
  const upd = await skills.requireSkill(String(skill._id));
  assert.ok(upd.revision !== oldRev && await SkillAsset.countDocuments({ skillId: skill._id, revision: oldRev }) === 0 && (await skills.readSkillAsset(String(skill._id), 'scripts/run.py')).data.toString() === 'updated ref');
  await skills.setManagedSkillEnabled(String(skill._id), false);
  assert.equal((await skills.listEnabledSkills()).length, 0);
  await assert.rejects(() => handlers.load_skill({ skillId: String(skill._id) }), /停用/);
  await skills.setManagedSkillEnabled(String(skill._id), true);

  const conv = await Conversation.create({ userId, title: '原始对话', projectId: project._id, messages: [{ role: 'user', content: `参考 /api/files/${txt.fileId}`, parts: [att(txt)], providerState: { token: 'SECRET' } }] });
  await UserSettings.create({ userId, nickname: '备份姓名', permissions: { browser: true }, assistant: { name: '测试助手' } });
  const job = await backups.createBackup(userId, { selection: ['conversations', 'projects', 'files', 'settings'], password: 'long-test-password' });
  const up = new File([await readFile((await backups.backupDownload(userId, String(job._id))).path)], 'backup.vxb');
  await assert.rejects(() => backups.backupDownload(other, String(job._id)), /不存在/);
  const pv = await backups.inspectBackup(userId, up, 'long-test-password');
  assert.deepEqual([pv.counts.conversations, pv.counts.skills], [1, undefined]);
  await assert.rejects(() => backups.restoreBackup(userId, up, 'long-test-password', { digest: 'wrong' }), /先预览/);
  await UserSettings.updateOne({ userId }, { $set: { nickname: '现在姓名', permissions: { browser: false } } });
  await backups.restoreBackup(userId, up, 'long-test-password', { digest: pv.digest, applySettings: true });
  const restored = await Conversation.findOne({ userId, _id: { $ne: conv._id } }), rid = restored.messages[0].parts[0].fileData.fileId;
  assert.ok(restored.title.includes('恢复副本') && String(restored.projectId) !== String(project._id) && rid !== txt.fileId && restored.messages[0].content.includes(rid) && await StoredFile.exists({ userId, fileId: rid }) && restored.messages[0].providerState === undefined);
  assert.deepEqual([(await UserSettings.findOne({ userId })).nickname, (await UserSettings.findOne({ userId })).permissions.browser], ['备份姓名', false]);
  await BackupJob.create({ userId, status: 'running' });
  await assert.rejects(() => backups.createBackup(other, { selection: ['settings'], password: 'long-test-password' }), /已有备份/);
  await BackupJob.deleteMany({ status: 'running' });

  const sched = await backups.saveSchedule(userId, { selection: ['settings'], password: 'schedule-password-2026', frequency: 'weekly', hour: 2, minute: 30, weekday: 1 });
  assert.ok(sched.encryptedPassword === undefined && !JSON.stringify(await BackupSchedule.findById(sched._id).select('+encryptedPassword').lean()).includes('schedule-password-2026'));
  const now = new Date(); await BackupSchedule.updateOne({ _id: sched._id }, { $set: { nextRunAt: new Date(now.getTime() - 1000) } });
  await backups.runDueBackups(now); await backups.runDueBackups(now);
  assert.ok((await BackupSchedule.findById(sched._id)).nextRunAt > now && (await BackupJob.countDocuments({ scheduleId: sched._id, status: 'completed' })) === 1);

  const av = await createStoredFile({ userId, input: PNG, originalName: 'avatar.png', mimeType: 'image/png', extension: 'png', category: 'image', kind: 'avatar', ownerType: 'avatar', ownerId: userId });
  await UserSettings.updateOne({ userId }, { $set: { avatarFileId: av.fileId, assistant: { name: '测试助手', avatarFileId: av.fileId } } });
  const j2 = await backups.createBackup(userId, { selection: ['files', 'settings', 'conversations', 'projects'], password: 'roundtrip-password-2026' });
  const up2 = new File([await readFile((await backups.backupDownload(userId, String(j2._id))).path)], 'r.vxb');
  await assert.rejects(() => backups.inspectBackup(userId, up2, 'incorrect-password'), /密码错误/);
  const lock = await BackupJob.create({ userId, status: 'running' }); await assert.rejects(() => backups.inspectBackup(other, up2, 'roundtrip-password-2026'), /已有备份/); await lock.deleteOne();
  const pv2 = await backups.inspectBackup(userId, up2, 'roundtrip-password-2026');
  await backups.restoreBackup(userId, up2, 'roundtrip-password-2026', { digest: pv2.digest, applySettings: true });
  const us2 = await UserSettings.findOne({ userId }), rAv = await StoredFile.findOne({ userId, fileId: us2.avatarFileId });
  assert.deepEqual([us2.avatarFileId !== av.fileId, us2.assistant.avatarFileId, rAv.ownerType, rAv.ownerId, rAv.kind, us2.chatMediaSettings], [true, us2.avatarFileId, 'avatar', userId, 'avatar', undefined]);

  const regUser = oid(), regConv = await Conversation.create({ userId: regUser, title: 'registry', messages: [{ id: 'rm', role: 'model', content: '', thinkingTimeline: [] }] });
  const regTask = await WorkbenchTask.create({ userId: regUser, conversationId: regConv._id, requestId: 'reg', fingerprint: 'reg', userMessageId: 'ru', modelMessageId: 'rm', model: 'deepseek-flash', status: 'running' });
  await SkillAsset.create({ revision: upd.revision, skillId: skill._id, path: 'pixel.png', data: PNG, size: PNG.length });
  const [sharedFile] = await files.uploadLibrary(regUser, [new File(['跨项目共享内容42'], 'registry-shared.txt', { type: 'text/plain' })], null);
  const reg = await createTaskTools(regTask, new AbortController().signal, async () => {});
  const exec = (name, args) => reg.execute({ id: `c-${Math.random()}`, name, arguments: JSON.stringify(args) });
  assert.ok(JSON.parse(await exec('list_documents', {})).some(i => i.fileId === sharedFile.fileId) && /跨项目共享内容42/.test(await exec('read_file', { fileId: sharedFile.fileId })));
  const imgOut = await exec('read_skill_file', { skillId: String(skill._id), path: 'pixel.png' });
  const msgs = await reg.prepareMessages([], { protocol: 'responses' });
  assert.ok(/loaded/.test(imgOut) && !imgOut.includes(PNG.toString('base64')) && JSON.stringify(msgs).includes(PNG.toString('base64')) && !JSON.stringify(await WorkbenchTaskEvent.find({ taskId: regTask._id }).lean()).includes(PNG.toString('base64')));
  await WorkbenchTask.updateOne({ _id: regTask._id }, { $set: { status: 'completed' } });
});

test('引用保护删除、账号删除围栏、远端备份权限中断与 Skills CLI 隔离安装迁移', async t => {
  const u1 = oid(), t1 = oid(), c1 = oid(), f1 = await makeFile(u1, 'task', t1);
  await WorkbenchTask.create({ _id: t1, userId: u1, conversationId: c1, requestId: oid(), fingerprint: 'del', userMessageId: 'q', modelMessageId: 'a', model: 'test', status: 'completed', artifacts: [{ fileId: f1.fileId }] });
  await Conversation.create({ _id: c1, userId: u1, title: '复用成果的对话', messages: [{ id: 'q', role: 'user', content: 'c' }, { id: 'a', role: 'model', content: 'ok', taskId: t1, artifacts: [{ fileId: f1.fileId }] }, { id: 'r', role: 'user', parts: [att(f1)] }] });
  await assert.rejects(() => updateConversationForUser(c1, u1, { deleteMessageId: 'a' }), e => e.status === 409 && /shared.txt/.test(e.message) && /复用成果的对话/.test(e.message));
  await updateConversationForUser(c1, u1, { deleteMessageId: 'r' }); await updateConversationForUser(c1, u1, { deleteMessageId: 'a' });
  assert.equal(await StoredFile.exists({ fileId: f1.fileId }), null);

  const u2 = oid(), p2 = await WorkspaceProject.create({ userId: u2, name: '保留附件项目' }), f2 = await makeFile(u2, 'project', String(p2._id));
  const c2 = await Conversation.create({ userId: u2, title: '引用共享资料', projectId: p2._id, messages: [{ id: 'ref', role: 'user', parts: [att(f2)] }] });
  await assert.rejects(() => deleteProjectDocument({ userId: u2, projectId: String(p2._id), fileId: f2.fileId }), e => e.status === 409 && /引用共享资料/.test(e.message));
  await assert.rejects(() => catalog.deleteProjectForUser(u2, String(p2._id)), e => e.status === 409 && /shared.txt/.test(e.message));
  await updateConversationForUser(String(c2._id), u2, { deleteMessageId: 'ref' }); await catalog.deleteProjectForUser(u2, String(p2._id));
  assert.deepEqual([await WorkspaceProject.exists({ _id: p2._id }), (await Conversation.findById(c2._id)).projectId], [null, null]);

  for (const [title, act] of [['保留文件链接', (u, c) => deleteConversationForUser(c, u)], ['保留附件链接', (u, c, f) => deleteConversationDocument({ userId: u, conversationId: c, fileId: f.fileId })], ['使用导入附件', (u, c) => updateConversationForUser(c, u, { messages: [] })]]) {
    const u = oid(), cid = oid(), f = await makeFile(u, 'conversation', cid);
    await Conversation.create({ _id: cid, userId: u, title: '来源', messages: [{ id: 'o', role: 'user', parts: [att(f)] }] });
    await Conversation.create({ userId: u, title, messages: [{ role: 'user', content: `/api/files/${f.fileId}` }] });
    await assert.rejects(() => act(u, cid, f), e => e.status === 409 && e.message.includes(title));
    assert.ok(await Conversation.exists({ _id: cid }) && await StoredFile.exists({ fileId: f.fileId }));
  }

  const u3 = oid(), c3 = oid(), t3 = oid(), f3 = await makeFile(u3, 'task', t3);
  await WorkbenchTask.create({ _id: t3, userId: u3, conversationId: c3, requestId: oid(), fingerprint: 'rerun', userMessageId: 'q', modelMessageId: 'a', model: 'm', status: 'completed', artifacts: [{ fileId: f3.fileId }] });
  await Conversation.create({ _id: c3, userId: u3, title: '重做', messages: [{ id: 'q', role: 'user', content: '原' }, { id: 'a', role: 'model', content: '果', taskId: t3 }] });
  await Conversation.create({ userId: u3, title: '继续使用原成果', messages: [{ role: 'user', parts: [att(f3)] }] });
  await assert.rejects(() => createTask(u3, { conversationId: c3, requestId: randomUUID(), prompt: '改', replaceFromMessageId: 'q' }), e => e.status === 409 && /继续使用原成果/.test(e.message));
  await saveAdminModelSettings({ ...DEFAULT_MODEL_SETTINGS, clearApiKey: true }, u3);
  await assert.rejects(() => createTask(oid(), { requestId: randomUUID(), prompt: '无密钥' }), e => e.status === 503);

  const wUser = await User.create({ email: 'wait@example.com', password: 't' }), bUser = await User.create({ email: 'bk@example.com', password: 't' });
  await WorkbenchTask.create({ userId: wUser._id, conversationId: oid(), requestId: oid(), fingerprint: 'w', userMessageId: 'q', modelMessageId: 'a', model: 't', status: 'waiting_approval' });
  await assert.rejects(() => deleteUserAndData(String(wUser._id)), e => e instanceof UserOperationLeaseError && e.code === 'USER_ACTIVE_WORKBENCH_TASKS' && e.statusCode === 409);
  await BackupJob.create({ userId: bUser._id, status: 'running' });
  await assert.rejects(() => deleteUserAndData(String(bUser._id)), e => e instanceof UserOperationLeaseError && e.code === 'USER_ACTIVE_BACKUP' && e.statusCode === 409);
  await BackupJob.deleteMany({ userId: bUser._id, status: 'running' });

  const uSched = oid(), now = new Date('2026-10-26T10:00:00Z'), dest = { connectionId: oid(), path: 'backups' };
  const s = await backups.saveSchedule(uSched, { selection: ['settings'], password: 'schedule-password-2026', frequency: 'daily', hour: 2, minute: 30, weekday: 1, enabled: false });
  await BackupSchedule.updateOne({ _id: s._id }, { $set: { nextRunAt: new Date('2026-10-20T18:30:00Z') } });
  assert.equal((await backups.setScheduleEnabled(uSched, String(s._id), true, now)).nextRunAt.toISOString(), '2026-10-26T18:30:00.000Z');
  await assert.rejects(() => backups.setScheduleEnabled(oid(), String(s._id), true, now), e => e.status === 404);
  await assert.rejects(() => backups.createBackup(uSched, { selection: ['settings'], password: 'remote-password-2026', destination: dest }), e => e.status === 403 && /外部工具权限/.test(e.message));
  await assert.rejects(() => backups.saveSchedule(uSched, { selection: ['settings'], password: 'remote-password-2026', frequency: 'daily', hour: 2, minute: 30, weekday: 1, destination: dest }), e => e.status === 403);
  await BackupSchedule.updateOne({ _id: s._id }, { $set: { destination: dest, nextRunAt: new Date(Date.now() - 1000) } });
  await backups.runDueBackups(new Date());
  assert.match((await BackupSchedule.findById(s._id)).lastError, /外部工具权限/);

  const uRev = oid(); await UserSettings.create({ userId: uRev, permissions: { externalTools: true } });
  const conn = await createConnection(uRev, { name: 'cancel', kind: 's3', config: { url: 'https://93.184.216.34', root: '' }, credentials: {} });
  const upHold = deferred();
  const sp = t.mock.method(childProcess, 'spawn', (_c, args, opts) => {
    assert.equal(args[0], 'copyto');
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), kill: () => { child.emit('close', 1); return true; } });
    opts.signal.addEventListener('abort', () => { child.emit('error', opts.signal.reason); child.emit('close', 1); }, { once: true });
    upHold.resolve(opts.signal); return child;
  });
  syncBuiltinESMExports();
  try {
    const op = backups.createBackup(uRev, { selection: ['settings'], password: 'remote-password-2026', destination: { connectionId: String(conn._id), path: 'backups' } });
    const rej = assert.rejects(op, e => e.status === 403 && /上传已停止/.test(e.message));
    const sig = await upHold.promise; await settingsService.updateUserProfileSettings(uRev, { permissions: { externalTools: false } }); await rej;
    assert.ok(sig.aborted && (await BackupJob.findOne({ userId: uRev })).status === 'failed');
  } finally { sp.mock.restore(); syncBuiltinESMExports(); }

  assert.equal(normalizeSkillSource('Vercel-Labs/skills'), 'https://github.com/vercel-labs/skills');
  assert.equal(normalizeSkillSource('https://github.com/vercel-labs/skills.git'), 'https://github.com/vercel-labs/skills');
  for (const bad of ['--help', 'file:///etc/passwd', '/tmp/skills', 'https://gitlab.com/a/b', 'https://t@github.com/a/b', 'https://github.com/a/b?t=1', 'https://github.com/a/b/tree/main/%2e%2e/p']) assert.throws(() => normalizeSkillSource(bad));
  for (const bad of ['../escape', '--all', 'a b', 'demo;echo bad', 'x/y']) assert.throws(() => validateSkillSlug(bad));
  const dir = await mkdtemp(path.join(os.tmpdir(), 'vrelay-skills-cli-'));
  try {
    const fixture = path.join(dir, 'source'), ws = path.join(dir, 'ws'), symRoot = path.join(dir, 'sym', '.agents', 'skills'), outside = path.join(dir, 'outside');
    await mkdir(fixture); await mkdir(symRoot, { recursive: true }); await mkdir(outside);
    await writeFile(path.join(fixture, 'SKILL.md'), '---\nname: vrelay-test-skill\ndescription: Verify\n---\nRead.');
    await writeFile(path.join(fixture, 'reference.txt'), '共享参考资料');
    assert.match(await runSkillsCli(['--version'], ws), /1\.7\.4/);
    await runSkillsCli(['add', fixture, '--agent', 'codex', '--skill', 'vrelay-test-skill', '--yes', '--copy'], ws);
    const inst = await readInstalledSkills(ws);
    assert.deepEqual([inst.length, inst[0].slug, inst[0].files.get('reference.txt').toString()], [1, 'vrelay-test-skill', '共享参考资料']);
    assert.match(await runSkillsCli(['list', '--agent', 'codex', '--json'], ws), /vrelay-test-skill/);
    await runSkillsCli(['remove', 'vrelay-test-skill', '--yes'], ws);
    assert.deepEqual(await readInstalledSkills(ws), []);
    await symlink(outside, path.join(symRoot, 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(() => readInstalledSkills(path.join(dir, 'sym')), /异常文件或链接/);
  } finally { await rm(dir, { recursive: true, force: true }); }

  const ent = deferred(), hld = deferred();
  const op1 = withSkillOperation(async () => { ent.resolve(); await hld.promise; return 'saved'; });
  await ent.promise; await assert.rejects(() => withSkillOperation(async () => 'dup'), /另一个技能操作/);
  hld.resolve(); assert.deepEqual([await op1, await withSkillOperation(async () => 'next')], ['saved', 'next']);
  await WorkbenchSkill.deleteMany({}); await SkillAsset.deleteMany({});
  const pid = new mongoose.Types.ObjectId();
  await WorkbenchSkill.collection.insertOne({ _id: pid, userId: new mongoose.Types.ObjectId(), builtinKey: 'research', name: '个人' });
  await SkillAsset.collection.insertOne({ userId: new mongoose.Types.ObjectId(), skillId: pid, path: 'old.txt', data: Buffer.from('old') });
  await WorkbenchSkill.collection.createIndex({ userId: 1, builtinKey: 1 }, { unique: true, partialFilterExpression: { builtinKey: { $type: 'string' } } });
  await SkillAsset.collection.createIndex({ userId: 1, skillId: 1, path: 1 }, { unique: true });
  const mSkill = await WorkbenchSkill.create({ managed: true, slug: 'shared', name: 'shared', description: '共享', content: 'i', revision: 'r1', source: { type: 'github', url: 'https://github.com/example/skills' } });
  await skills.migrateGlobalSkills(); await skills.migrateGlobalSkills();
  assert.deepEqual([await WorkbenchSkill.countDocuments(), Boolean(await WorkbenchSkill.exists({ _id: mSkill._id })), await SkillAsset.countDocuments(), (await WorkbenchSkill.collection.indexes()).some(i => i.name === 'userId_1_builtinKey_1'), (await SkillAsset.collection.indexes()).some(i => i.name === 'skillId_1_revision_1_path_1')], [1, true, 0, false, true]);
});
