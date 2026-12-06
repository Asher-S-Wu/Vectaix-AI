import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import { setupTestDb } from '../helpers/db.mjs';
import { validatePreferences, formatSoul, parseSoul, assistantPrompt } from '../../lib/shared/preferences.mjs';
import { resolveLocale, translate } from '../../lib/shared/i18n.mjs';
import { localizeMessage, systemMessages } from '../../lib/shared/systemMessages.mjs';
import { validatePlan, contextBudget } from '../../lib/server/workbench/plan.mjs';
import { compileToolSchema } from '../../lib/server/workbench/toolSchema.mjs';

await setupTestDb({ env: { DEEPSEEK_API_KEY: 'test-existing-model-key', MICU_OPENAI_IMAGE_API_KEY: 'test-existing-image-key', ELEVENLABS_API_KEY: 'test-existing-audio-key' } });
const { default: PlatformSettings } = await import('../../models/PlatformSettings.js');
const { default: MediaSettings } = await import('../../models/MediaSettings.js');
const { default: UserSettings } = await import('../../models/UserSettings.js');
const { default: Task } = await import('../../models/WorkbenchTask.js');
const { default: Event } = await import('../../models/WorkbenchTaskEvent.js');
const { migrateServiceCredentials, migrateApplicationBrand, migrateUserCapabilities } = await import('../../lib/server/settings/migration.js');
const { getAdminModelSettings, getModelConnection, saveAdminModelSettings } = await import('../../lib/server/models/service.js');
const { DEFAULT_MODEL_SETTINGS } = await import('../../lib/server/models/config.js');
const { DEFAULT_MEDIA_SETTINGS, getMediaSettings } = await import('../../lib/server/media/settings.js');
const { getAdminSandboxSettings, saveAdminSandboxSettings, getSandboxConnection } = await import('../../lib/server/sandbox/settings.js');
const { DEFAULT_SANDBOX_SETTINGS } = await import('../../lib/server/sandbox/config.js');
const { encryptSecret, decryptSecret } = await import('../../lib/server/security/secrets.mjs');
const { createTaskTools } = await import('../../lib/server/workbench/tools.js');
const { registerMediaTools } = await import('../../lib/server/workbench/mediaTools.js');

const resetSettings = () => Promise.all([PlatformSettings.deleteMany({}), MediaSettings.deleteMany({}), UserSettings.deleteMany({}), mongoose.connection.collection('settings_migrations').deleteMany({})]);

test('国际化、偏好 SOUL、计划/工具 Schema、沙盒配置与 Agent/空媒体工具注册', async () => {
  for (const [saved, accept, exp] of [[undefined, 'en-GB,en;q=0.9,zh-CN;q=0.5', 'en'], [undefined, 'zh-TW,zh;q=0.9,en;q=0.8', 'zh'], ['zh', 'en-US', 'zh'], ['en', 'zh-CN', 'en'], [undefined, 'en;q=0,zh;q=0.5', 'zh']]) assert.equal(resolveLocale(saved, accept), exp);
  assert.equal(translate('en', '共 {count} 项', 'Items: {count}', { count: 3 }), 'Items: 3');
  assert.throws(() => translate('en', '保存'), TypeError);
  assert.throws(() => translate('en', '{count}', '{count}'), /Missing translation/);
  for (const [zh, en] of systemMessages) assert.deepEqual([...zh.matchAll(/\{(\d+)\}/g)].map(x => x[1]).sort(), [...en.matchAll(/\{(\d+)\}/g)].map(x => x[1]).sort(), zh);
  const en = localizeMessage('密码长度至少为 12 个字符', 'en');
  assert.deepEqual([en, localizeMessage(en, 'zh'), localizeMessage('客户写下的项目名称与第三方诊断', 'en'), localizeMessage('文字最多 500 个字', 'en'), localizeMessage('“文件名.png”：头像文件，请在个人资料或助手设置中更换或移除头像', 'en')], ['Use at least 12 characters for your password.', '密码长度至少为 12 个字符', '客户写下的项目名称与第三方诊断', 'Text can contain up to 500 characters.', '“文件名.png”: Avatar file. Replace or remove the avatar in your profile or assistant settings.']);
  assert.match(localizeMessage('项目名称不能为空，且最多 200 个字', 'en'), /^Project name is required/);

  assert.deepEqual(validatePreferences({ permissions: { browser: true, notifications: false } }), { permissions: { browser: true, notifications: false } });
  for (const bad of [{ permissions: { browser: 'yes' } }, { permissions: { shell: true } }, { assistant: { language: 'wrong' } }, { appearance: { completionSoundVolume: 101 } }]) assert.throws(() => validatePreferences(bad));
  const soul = { name: '小助手', language: 'zh', style: '简洁', instructions: '先列来源\n再给结论', avatarFileId: null };
  assert.deepEqual(parseSoul(formatSoul(soul)), soul);
  assert.ok(/当前用户/.test(assistantPrompt(soul)) && /先列来源/.test(assistantPrompt(soul)));

  const checkSchema = compileToolSchema({ type: 'object', required: ['rows'], additionalProperties: false, properties: { rows: { type: 'array', minItems: 1, items: { type: 'object', required: ['name', 'value'], additionalProperties: false, properties: { name: { type: 'string', minLength: 1 }, value: { anyOf: [{ type: 'number', minimum: 0 }, { type: 'null' }] } } } }, mode: { enum: ['read', 'write'] } } });
  assert.deepEqual(checkSchema({ rows: [{ name: 'x', value: null }, { name: 'y', value: 1.5 }] }).rows[1], { name: 'y', value: 1.5 });
  for (const bad of [{ rows: [] }, { rows: [{ name: 'x', value: -1 }] }, { rows: [{ name: 'x' }] }, { rows: [{ name: 'x', value: 1 }], mode: 'delete' }, { rows: [{ name: 'x', value: 1 }], extra: true }]) assert.throws(() => checkSchema(bad), /工具参数无效/);

  assert.throws(() => validatePlan([{ id: 'a', title: '查资料', status: 'in_progress' }, { id: 'b', title: '写报告', status: 'in_progress' }]), /一个/);
  assert.throws(() => validatePlan([{ id: 'a', title: '', status: 'pending' }]), /标题/);
  assert.ok(contextBudget({ contextWindow: 128000, maxOutputTokens: 120000 }) > 80000);

  const uid = new mongoose.Types.ObjectId();
  assert.deepEqual([await getAdminSandboxSettings(), await getSandboxConnection()], [{ config: { ...DEFAULT_SANDBOX_SETTINGS, hasApiKey: false } }, null]);
  const sbCfg = { ...DEFAULT_SANDBOX_SETTINGS, enabled: true, environmentId: '00000000-0000-4000-8000-000000000001', apiKey: 'sandbox_test_admin_key' };
  const savedSb = await saveAdminSandboxSettings(sbCfg, uid);
  const { enabled: _e, ...sbConn } = sbCfg;
  assert.deepEqual([savedSb.config.hasApiKey, savedSb.config.apiKey, await getSandboxConnection()], [true, undefined, sbConn]);
  await saveAdminSandboxSettings({ ...sbCfg, apiKey: '', timeoutSeconds: 60 }, uid);
  assert.deepEqual([(await getSandboxConnection()).apiKey, (await getSandboxConnection()).timeoutSeconds], [sbCfg.apiKey, 60]);
  assert.deepEqual([(await saveAdminSandboxSettings({ ...sbCfg, enabled: false, apiKey: '', clearApiKey: true }, uid)).config.hasApiKey, await getSandboxConnection()], [false, null]);

  const task = await Task.create({ userId: uid, conversationId: new mongoose.Types.ObjectId(), requestId: 'plan', fingerprint: 'plan', userMessageId: 'u', modelMessageId: 'a', prompt: '调查并制作报告', model: 'test', status: 'running', webSearch: { enabled: false }, mediaSettings: {} });
  const ctrl = new AbortController();
  const reg = await createTaskTools(task, ctrl.signal, async () => ctrl.signal.throwIfAborted(), { provider: 'responses', nativeInputs: ['text'], contextWindow: 128000, maxOutputTokens: 8192 });
  const names = reg.definitions().map(t => t.name);
  assert.ok(names.includes('update_plan') && !['read_memory', 'save_memory', 'search_web'].some(n => names.includes(n)));
  const plan = [{ id: 'research', title: '核实资料', status: 'in_progress' }, { id: 'report', title: '交付报告', status: 'pending' }];
  await reg.execute({ id: 'cp', name: 'update_plan', arguments: JSON.stringify({ steps: plan }) });
  assert.deepEqual([(await Task.findById(task._id)).plan[0].status, (await Event.findOne({ taskId: task._id, type: 'plan' }).lean()).data.plan], ['in_progress', plan]);
  await reg.execute({ id: 'cs', name: 'save_progress', arguments: JSON.stringify({ summary: '已找到两份资料，接下来核实并写报告。' }) });
  const msgs = await reg.prepareMessages([{ role: 'user', content: '很长的旧资料' }]);
  assert.ok(/调查并制作报告/.test(msgs[0].content) && /两份资料/.test(msgs[0].content));
  ctrl.abort(new Error('用户停止'));
  await assert.rejects(reg.execute({ id: 'st', name: 'update_plan', arguments: JSON.stringify({ steps: plan }) }), /用户停止/);
  assert.equal(await Event.countDocuments({ taskId: task._id, type: 'plan' }), 1);

  const mEntries = [];
  await registerMediaTools({ registry: { add: e => mEntries.push(e) }, task: await Task.findById(task._id).lean(), signal: new AbortController().signal, assertActive: async () => {} });
  const cap = await mEntries.find(e => e.definition.name === 'media_capabilities').execute();
  assert.ok(Object.values(cap).every(v => v.available === false) && mEntries.some(e => e.definition.name === 'list_media') && !mEntries.some(e => e.definition.name === 'generate_speech'));
  assert.deepEqual(Object.keys(cap).sort(), ['audio', 'image']);
});

test('品牌合并、权限清理与凭据/旧语音商迁移全路径', async () => {
  await resetSettings();
  const u1 = new mongoose.Types.ObjectId(), u2 = new mongoose.Types.ObjectId();
  await UserSettings.create([{ userId: u1, assistant: { name: 'Vrelay AI', instructions: '保留工作要求', language: 'zh-CN' } }, { userId: u2, assistant: { name: '我的助手' } }]);
  const encKey = encryptSecret('existing-key', 'platform:model');
  await PlatformSettings.create({ _id: 'platform', modelConfig: { ...DEFAULT_MODEL_SETTINGS, displayName: 'Vrelay AI', encryptedApiKey: encKey } });
  await mongoose.connection.collection('settings_migrations').insertOne({ _id: 'vrelay-service-credentials-v1' });
  await migrateApplicationBrand();
  assert.deepEqual([(await UserSettings.findOne({ userId: u1 }).lean()).assistant, (await UserSettings.findOne({ userId: u2 }).lean()).assistant.name, (await PlatformSettings.findById('platform').lean()).modelConfig.displayName, (await PlatformSettings.findById('platform').lean()).modelConfig.encryptedApiKey], [{ name: 'Vectaix AI', instructions: '保留工作要求', language: 'zh-CN' }, '我的助手', 'Vectaix AI', encKey]);
  await UserSettings.updateOne({ userId: u1 }, { $set: { 'assistant.name': 'Vrelay AI' } }); await migrateApplicationBrand();
  assert.equal((await UserSettings.findOne({ userId: u1 }).lean()).assistant.name, 'Vrelay AI');

  await resetSettings();
  await PlatformSettings.create({ _id: 'platform', modelConfig: { ...DEFAULT_MODEL_SETTINGS, displayName: '团队专用模型' } });
  await migrateApplicationBrand();
  assert.equal((await PlatformSettings.findById('platform').lean()).modelConfig.displayName, '团队专用模型');

  await resetSettings();
  const usCol = mongoose.connection.collection('usersettings'), migCol = mongoose.connection.collection('settings_migrations'), schCol = mongoose.connection.collection('backupschedules'), memCol = mongoose.connection.collection('workbenchmemories');
  await migCol.insertOne({ _id: 'capabilities-v1', completedAt: new Date() });
  const { insertedId } = await usCol.insertOne({ userId: new mongoose.Types.ObjectId(), permissions: { microphone: true, camera: true, clipboard: true, geolocation: true, browser: true, notifications: false } });
  await schCol.insertMany([{ name: 'mixed', selection: ['files', 'skills', 'memories'], enabled: true }, { name: 'removed', selection: ['memories'], enabled: true }]);
  await memCol.insertOne({ content: '旧记忆' });
  await migrateUserCapabilities(); await migrateUserCapabilities();
  assert.deepEqual([(await schCol.findOne({ name: 'mixed' })).selection, (await schCol.findOne({ name: 'removed' })).enabled, await memCol.countDocuments(), (await usCol.findOne({ _id: insertedId })).permissions, await migCol.countDocuments({ _id: 'vrelay-agent-v1' })], [['files'], false, 0, { browser: true, notifications: false }, 1]);

  await resetSettings();
  await migrateServiceCredentials();
  const { config } = await getAdminModelSettings();
  assert.deepEqual([config.hasApiKey, config.modelId, config.baseUrl, config.protocol, config.contextWindow, config.maxOutputTokens, (await getModelConnection()).provider.apiKey], [true, 'deepseek-flash', 'https://api.deepseek.com', 'responses', 1048576, 32768, process.env.DEEPSEEK_API_KEY]);
  const media = await MediaSettings.findById('media').lean(), visible = await getMediaSettings();
  for (const [k, v] of [['image', process.env.MICU_OPENAI_IMAGE_API_KEY], ['audio', process.env.ELEVENLABS_API_KEY]]) assert.deepEqual([decryptSecret(media[k].encryptedApiKey, `media:${k}`), visible[k].hasApiKey, visible[k].enabled, visible[k].baseUrl], [v, true, true, DEFAULT_MEDIA_SETTINGS[k].baseUrl]);
  await saveAdminModelSettings({ ...config, displayName: '管理员设置', clearApiKey: true }, new mongoose.Types.ObjectId());
  await MediaSettings.updateOne({ _id: 'media' }, { $set: { 'image.enabled': false, 'audio.speed': 1.25 }, $unset: { 'image.encryptedApiKey': '' } });
  await migrateServiceCredentials();
  assert.deepEqual([(await getAdminModelSettings()).config.displayName, (await getAdminModelSettings()).config.hasApiKey, (await getMediaSettings()).image.hasApiKey, (await getMediaSettings()).image.enabled, (await getMediaSettings()).audio.speed], ['管理员设置', false, false, false, 1.25]);

  await resetSettings();
  const { config: c2 } = await saveAdminModelSettings({ ...DEFAULT_MODEL_SETTINGS, apiKey: 'test-admin-model-key' }, new mongoose.Types.ObjectId());
  const imgCfg = { ...DEFAULT_MEDIA_SETTINGS.image, size: '1280x720', encryptedApiKey: encryptSecret('test-admin-image-key', 'media:image') };
  await MediaSettings.create({ _id: 'media', image: imgCfg }); await migrateServiceCredentials();
  assert.deepEqual([(await getAdminModelSettings()).config, (await getModelConnection()).provider.apiKey, (await MediaSettings.findById('media').lean()).image, decryptSecret((await MediaSettings.findById('media').lean()).audio.encryptedApiKey, 'media:audio')], [c2, 'test-admin-model-key', imgCfg, process.env.ELEVENLABS_API_KEY]);

  await resetSettings();
  const img2 = { ...DEFAULT_MEDIA_SETTINGS.image, size: '2048x1152' };
  await MediaSettings.create({ _id: 'media', image: img2, audio: { provider: 'fish', voiceId: 'old-voice', encryptedApiKey: encryptSecret('old-fish-key', 'media:audio') } });
  await MediaSettings.collection.updateOne({ _id: 'media' }, { $set: { qwenAudio: { enabled: true }, audioProvider: 'qwen' } });
  await migCol.insertOne({ _id: 'vrelay-service-credentials-v1' });
  await migrateServiceCredentials();
  const m2 = await MediaSettings.findById('media').lean();
  assert.deepEqual([m2.image, m2.audio.provider, m2.audio.voiceId, decryptSecret(m2.audio.encryptedApiKey, 'media:audio'), m2.qwenAudio, m2.audioProvider], [img2, 'elevenlabs', '', process.env.ELEVENLABS_API_KEY, undefined, undefined]);

  await resetSettings();
  const savedKey = process.env.ELEVENLABS_API_KEY; delete process.env.ELEVENLABS_API_KEY;
  try {
    await MediaSettings.create({ _id: 'media', audio: { provider: 'fish', enabled: true, encryptedApiKey: encryptSecret('old-fish-key', 'media:audio') } });
    await migrateServiceCredentials();
    const { audio } = await getMediaSettings(); assert.deepEqual([audio.provider, audio.enabled, audio.hasApiKey], ['elevenlabs', false, false]);
  } finally { process.env.ELEVENLABS_API_KEY = savedKey; }

  await migCol.deleteMany({});
  const filesCol = mongoose.connection.collection('storedfiles'), oldCol = mongoose.connection.collection('fishaudiogenerations'), uid3 = new mongoose.Types.ObjectId();
  await oldCol.insertOne({ generationId: 'old-generation', audioFileId: 'old-audio-file', userId: uid3 });
  await filesCol.insertMany([{ fileId: 'old-audio-file', userId: uid3, ownerType: 'audio-generation', ownerId: 'old-generation', kind: 'media-audio', storageKey: 'existing/path.mp3' }, { fileId: 'new-audio-file', userId: uid3, ownerType: 'audio-generation', ownerId: 'elevenlabs-generation', kind: 'media-audio' }]);
  await migrateServiceCredentials();
  const oldFile = await filesCol.findOne({ fileId: 'old-audio-file' });
  assert.deepEqual([oldFile.ownerType, oldFile.kind, oldFile.ownerId, oldFile.storageKey, (await filesCol.findOne({ fileId: 'new-audio-file' })).ownerType], ['library', 'library', null, 'existing/path.mp3', 'audio-generation']);
});
