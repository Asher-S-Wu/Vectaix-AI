import test from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
const mongo = await MongoMemoryServer.create();
process.env.MONGO_URI = mongo.getUri();
process.env.APP_SECRETS_KEY = Buffer.alloc(32, 8).toString('base64');
const service = await import('../../lib/server/models/service.js');
const { DEFAULT_MODEL_SETTINGS } = await import('../../lib/server/models/config.js');
const { default: PlatformSettings } = await import('../../models/PlatformSettings.js');
const userId = new mongoose.Types.ObjectId();
const settings = { ...DEFAULT_MODEL_SETTINGS, apiKey: 'admin-secret-key' };
test.after(async () => { await mongoose.disconnect(); await mongo.stop(); });
test('未配置密钥时对话服务明确停用', async () => {
  assert.deepEqual(await service.getPublicModels(), { models: [], defaultModelId: null });
  await assert.rejects(service.getModelConnection(), error => error.status === 503);
});
test('全家桶固定官方地址与模型，密钥加密保存且不公开', async () => {
  const saved = await service.saveAdminModelSettings(settings, userId);
  const raw = await PlatformSettings.findById('platform').lean();
  assert.ok(raw.modelConfig.encryptedApiKey.data);
  const connection = await service.getModelConnection();
  assert.equal(connection.provider.apiKey, settings.apiKey);
  assert.equal(connection.provider.baseUrl, 'https://api.deepseek.com');
  assert.equal(connection.model.id, 'deepseek-flash');
  assert.equal(connection.model.provider, 'deepseek');
  assert.deepEqual(connection.model.requestOptions.reasoning, { effort: 'high' });
  for (const result of [saved, await service.getPublicModels(), await service.getAdminModelSettings()]) assert.doesNotMatch(JSON.stringify(result), /admin-secret-key|encryptedApiKey|"iv"|"tag"/);
});
test('禁止改成其他服务商或不支持全家桶的模型', () => {
  for (const patch of [{ baseUrl: 'https://other.example.com' }, { protocol: 'messages' }, { modelId: 'deepseek-v4-pro' }, { reasoningEffort: 'invalid' }, { voiceId: 'invalid' }, { maxOutputTokens: 393217 }]) assert.throws(() => service.validateModelSettings({ ...settings, ...patch }));
});
test('修改显示名保留密钥，删除密钥后停用全部对话能力', async () => {
  await service.saveAdminModelSettings({ ...settings, apiKey: '', displayName: '助手', voiceId: 'tide' }, userId);
  assert.equal((await service.getModelConnection()).provider.apiKey, settings.apiKey);
  assert.equal((await service.getAdminModelSettings()).config.voiceId, 'tide');
  await service.saveAdminModelSettings({ ...settings, apiKey: '', clearApiKey: true }, userId);
  assert.deepEqual(await service.getPublicModels(), { models: [], defaultModelId: null });
  await assert.rejects(service.getModelConnection(), error => error.status === 503);
});
