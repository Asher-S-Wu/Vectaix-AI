import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import { setupTestDb } from '../helpers/db.mjs';
import { PNG, createSessionUser, callRoute } from '../helpers/api.mjs';

delete process.env.DEEPSEEK_API_KEY;
delete process.env.ELEVENLABS_API_KEY;
await setupTestDb({ env: { ADMIN_EMAILS: 'admin@example.com,audio-delete@example.com,skills-admin@example.com' } });
const { default: User } = await import('../../models/User.js');
const { default: AudioGeneration } = await import('../../models/ElevenLabsAudioGeneration.js');
const { saveAdminModelSettings } = await import('../../lib/server/models/service.js');
const { DEFAULT_MODEL_SETTINGS } = await import('../../lib/server/models/config.js');
const publicModels = await import('../../app/api/models/route.js');
const modelAdmin = await import('../../app/api/admin/models/route.js');
const mediaAdmin = await import('../../app/api/admin/media/route.js');
const skills = await import('../../app/api/admin/skills/route.js');
const skill = await import('../../app/api/admin/skills/[id]/route.js');
const skillUpdate = await import('../../app/api/admin/skills/[id]/update/route.js');
const audioDelete = await import('../../app/api/media/audio/elevenlabs/generations/[id]/route.js');
const upload = await import('../../app/api/upload/route.js');

await saveAdminModelSettings({ ...DEFAULT_MODEL_SETTINGS, apiKey: 'never-show-this-secret' }, new mongoose.Types.ObjectId());
const login = async email => (await createSessionUser(email)).token;

test('模型目录、管理后台、技能与媒体路由权限隔离及脱敏', async () => {
  const member = await login('member@example.com'), admin = await login('admin@example.com'), skillsAdmin = await login('skills-admin@example.com');
  assert.equal((await callRoute(null, publicModels.GET, 'http://test/api/models')).status, 401);
  process.env.DEEPSEEK_API_KEY = 'never-show-this-secret';
  const pubRes = await callRoute(member, publicModels.GET, 'http://test/api/models');
  const pub = await pubRes.json();
  assert.deepEqual([pubRes.status, pub.models.length, JSON.stringify(pub).includes('never-show-this-secret'), pub.models[0].baseUrl, pub.models[0].requestOptions, pub.models[0].headers], [200, 1, false, undefined, undefined, undefined]);

  const idParams = { id: new mongoose.Types.ObjectId().toString() };
  for (const token of [null, member]) {
    for (const [handler, method, url, params] of [
      [modelAdmin.GET, 'GET', 'http://test/api/admin/models'], [modelAdmin.PUT, 'PUT', 'http://test/api/admin/models'],
      [skills.GET, 'GET', 'http://test/api/admin/skills'], [skills.POST, 'POST', 'http://test/api/admin/skills'],
      [skill.PATCH, 'PATCH', 'http://test/api/admin/skills/id', idParams], [skill.DELETE, 'DELETE', 'http://test/api/admin/skills/id', idParams],
      [skillUpdate.POST, 'POST', 'http://test/api/admin/skills/id/update', idParams],
    ]) {
      assert.equal((await callRoute(token, handler, new Request(url, { method, body: method === 'PUT' ? '{}' : undefined }), { params })).status, 403, `${method} ${url}`);
    }
  }
  const admBody = await (await callRoute(admin, modelAdmin.GET, 'http://test/api/admin/models')).json();
  assert.equal(admBody.config.hasApiKey, true);
  assert.doesNotMatch(JSON.stringify(admBody), /never-show-this-secret|encryptedApiKey/);
  assert.ok(Array.isArray((await (await callRoute(skillsAdmin, skills.GET, 'http://test/api/admin/skills')).json()).skills));

  for (const provider of ['elevenlabs', 'minimax']) {
    const voices = await import(`../../app/api/media/audio/${provider}/voices/route.js`);
    const generations = await import(`../../app/api/media/audio/${provider}/generations/route.js`);
    const generation = await import(`../../app/api/media/audio/${provider}/generations/[id]/route.js`);
    for (const [route, seg] of [[voices, 'voices'], [generations, 'generations']]) {
      assert.equal((await callRoute(null, route.GET, `http://test/api/media/audio/${provider}/${seg}`)).status, 401);
      assert.equal((await callRoute(member, route.GET, `http://test/api/media/audio/${provider}/${seg}`)).status, 200);
    }
    assert.equal((await callRoute(member, generations.POST, new Request(`http://test/api/media/audio/${provider}/generations`, { method: 'POST', body: '{}' }))).status, 400);
    assert.equal((await callRoute(member, generation.DELETE, new Request(`http://test/api/media/audio/${provider}/generations/missing`, { method: 'DELETE' }), { params: { id: 'missing' } })).status, 404);
  }
  assert.equal((await callRoute(member, mediaAdmin.GET, 'http://test/api/admin/media')).status, 403);
  assert.equal((await callRoute(member, mediaAdmin.PUT, new Request('http://test/api/admin/media', { method: 'PUT', body: '{}' }))).status, 403);
});

test('语音删除与文件上传内部异常不向用户暴露细节', async t => {
  const member = await login('audio-delete@example.com');
  t.mock.method(console, 'error', () => {});
  t.mock.method(AudioGeneration, 'findOne', () => { throw new Error('内部数据库异常：private-value'); });
  const delRes = await callRoute(member, audioDelete.DELETE, new Request('http://test/api/media/audio/elevenlabs/generations/sample', { method: 'DELETE' }), { params: { id: 'sample' } });
  assert.equal(delRes.status, 500);
  assert.deepEqual(await delRes.json(), { success: false, message: '删除语音记录失败' });

  const form = new FormData();
  form.set('kind', 'avatar');
  form.set('file', new File([PNG], 'avatar.png', { type: 'image/png' }));
  t.mock.method(User, 'updateOne', () => { throw new Error('internal-upload-secret'); });
  const upRes = await callRoute(member, upload.POST, new Request('http://test/api/upload', { method: 'POST', body: form }));
  assert.equal(upRes.status, 500);
  assert.deepEqual(await upRes.json(), { error: '文件上传失败' });
});
