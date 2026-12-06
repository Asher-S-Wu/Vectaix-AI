import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import User from '../../models/User.js';
import { BASE, PNG, deferred, assertNoOverflow, withPage, btn, lnk, lbl, txt } from '../helpers/ui.mjs';

test('头像生命周期、远端备份/模板/助手/用户管理、后台 DeepSeek 与云端沙盒配置', { timeout: 180000 }, async () => {
  await withPage({ role: 'admin', timeout: 10000 }, async (page, context) => {
    assert.equal((await context.request.post(`${BASE}/api/auth/register`, { data: { email: `avatar-${Date.now()}@example.test`, password: 'Vrelay-Test-2026!', confirmPassword: 'Vrelay-Test-2026!' } })).status(), 200);
    const settings = (await (await context.request.get(`${BASE}/api/settings`)).json()).settings, def = settings.avatar;
    assert.match(def, /^\/avatars\/[a-z]+\.svg$/);
    const asset = await context.request.get(`${BASE}${def}`);
    assert.ok(asset.status() === 200 && /image\/svg\+xml/.test(asset.headers()['content-type']));
    assert.equal((await (await context.request.put(`${BASE}/api/settings`, { data: { nickname: settings.nickname } })).json()).settings.avatar, def);
    await page.goto(BASE);
    const sideAv = btn(page, '设置').locator('img'); await sideAv.waitFor(); assert.equal(await sideAv.getAttribute('src'), def);
    await btn(page, '设置').click();
    const profAv = page.getByRole('img', { name: '我的头像', exact: true }); await profAv.waitFor();
    await lbl(page, '头像').setInputFiles({ name: '头像.png', mimeType: 'image/png', buffer: PNG }); await txt(page, '头像已更新').waitFor();
    const custom = (await (await context.request.get(`${BASE}/api/settings`)).json()).settings.avatar;
    assert.ok(/^\/api\/files\//.test(custom) && await profAv.getAttribute('src') === custom);
    await page.reload(); await profAv.waitFor(); assert.equal(await profAv.getAttribute('src'), custom);
    await btn(page, '恢复默认头像').click(); await txt(page, '已恢复默认头像').waitFor();
    assert.deepEqual([await profAv.getAttribute('src'), (await context.request.get(`${BASE}${custom}`)).status()], [def, 404]);
    await lnk(page, '返回对话').click(); await sideAv.waitFor(); assert.equal(await sideAv.getAttribute('src'), def);
  });

  await withPage({ role: 'admin', timeout: 10000 }, async page => {
    let subBk;
    await page.route('**/api/connections', r => r.fulfill({ json: { connections: [{ id: '507f1f77bcf86cd799439011', name: '远端资料库', kind: 'webdav', enabled: true, config: { url: 'https://example.test/dav' }, tools: [], resources: [], prompts: [] }] } }));
    await page.route('**/api/backups', r => { if (r.request().method() === 'POST') subBk = r.request().postDataJSON(); return r.fulfill({ json: { jobs: [] } }); });
    await page.route('**/api/backups/schedules', r => r.fulfill({ json: { schedules: [] } }));
    const cl = page.waitForResponse('**/api/connections'); await page.goto(`${BASE}/settings?section=backups`); await cl;
    await lbl(page, '备份密码').fill('long-test-password'); await lbl(page, '备份保存位置').click(); await page.getByRole('option', { name: '远端资料库', exact: true }).click();
    assert.deepEqual([await btn(page, '立即备份').isDisabled(), await btn(page, '添加定时备份').isDisabled()], [true, true]);
    await lbl(page, '远端文件夹').fill('backups'); await btn(page, '立即备份').click(); await page.getByRole('status').waitFor();
    assert.deepEqual(subBk.destination, { connectionId: '507f1f77bcf86cd799439011', path: 'backups' });

    const hold = deferred(); let creates = 0;
    const settings = {
      nickname: '', avatar: null, avatarFileId: null, chatSystemPrompt: '原指令',
      systemPrompts: [{ _id: '507f1f77bcf86cd799439012', name: '精简回复', content: '先说结论' }],
      assistant: { name: 'Vectaix AI', language: 'auto', style: '', instructions: '', avatarFileId: null },
      appearance: { themeMode: 'system', fontSize: 'medium', completionSoundVolume: 50 },
      permissions: { notifications: false, browser: false, externalTools: false },
    };
    await page.route('**/api/settings', async r => { if (r.request().method() === 'POST') { creates++; await hold.promise; } await r.fulfill({ json: { settings } }); });
    try {
      const sl = page.waitForResponse('**/api/settings'); await page.goto(`${BASE}/settings?section=general`); await sl;
      await btn(page, '管理指令模板').click(); const dlg = page.getByRole('dialog', { name: '对话指令与模板', exact: true }); await dlg.waitFor();
      await page.setViewportSize({ width: 844, height: 390 }); const b = await dlg.locator('[tabindex="-1"]').boundingBox(); assert.ok(b.y >= 0 && b.y + b.height <= 390);
      await page.setViewportSize({ width: 1280, height: 900 });
      await btn(dlg, '应用模板：精简回复').focus(); await page.keyboard.press('Enter');
      assert.equal(await dlg.getByLabel('后续对话使用的指令').inputValue(), '先说结论');
      await btn(dlg, '存为新模板').click();
      const cr = page.waitForRequest(r => r.url().endsWith('/api/settings') && r.method() === 'POST');
      await btn(dlg, '保存模板').click(); await cr; assert.equal(await btn(dlg, '保存模板').isDisabled(), true);
      hold.resolve(); await btn(dlg, '存为新模板').waitFor(); assert.equal(creates, 1);
      await page.keyboard.press('Escape'); await dlg.waitFor({ state: 'hidden' });
    } finally { hold.resolve(); }

    let failA = true;
    await page.route('**/api/settings', r => failA ? r.fulfill({ status: 503, json: { error: '设置读取失败，请重试' } }) : r.fulfill({ json: { settings: { assistant: { name: '我的助手', language: 'auto', style: '', instructions: '', avatarFileId: null } } } }));
    await page.goto(`${BASE}/settings?section=assistant`); await page.getByRole('alert').filter({ hasText: '设置读取失败' }).waitFor();
    failA = false; await btn(page, '重新加载').click(); assert.equal(await lbl(page, '助手名称').inputValue(), '我的助手');

    let deleted = false; const lastId = '507f1f77bcf86cd799439014';
    const user = (id, email) => ({ id, email, isAdmin: false, createdAt: '2026-08-01T00:00:00Z', conversationCount: 0 });
    await page.route('**/api/admin/users?*', r => {
      const p = Number(new URL(r.request().url()).searchParams.get('page'));
      const users = p === 2 && !deleted ? [user(lastId, 'last@example.test')] : [user('507f1f77bcf86cd799439015', 'first@example.test')];
      return r.fulfill({ json: { users, total: deleted ? 20 : 21, page: p, totalPages: deleted ? 1 : 2 } });
    });
    await page.route(`**/api/admin/users/${lastId}`, r => { deleted = true; return r.fulfill({ json: { success: true } }); });
    await page.goto(`${BASE}/settings?section=admin&adminSection=users`);
    const opener = btn(page, '管理用户'); await opener.click(); const udlg = page.getByRole('dialog', { name: '用户管理', exact: true });
    await btn(udlg, '下一页').click(); await txt(udlg, 'last@example.test').waitFor();
    await btn(udlg, '删除用户').click(); await btn(page.getByRole('alertdialog', { name: '删除用户', exact: true }), '删除').click();
    await txt(udlg, 'first@example.test').waitFor(); assert.equal(await btn(udlg, '下一页').count(), 0);
    await page.setViewportSize({ width: 390, height: 844 }); await assertNoOverflow(page);
    await page.keyboard.press('Escape'); await udlg.waitFor({ state: 'hidden' }); assert.equal(await opener.evaluate(el => el === document.activeElement), true);

    await page.setViewportSize({ width: 1280, height: 900 });
    let mSub, mCfg = { baseUrl: 'https://api.deepseek.com', protocol: 'responses', modelId: 'deepseek-flash', displayName: 'Vectaix AI', maxOutputTokens: 32768, reasoningEffort: 'high', voiceId: 'stella', hasApiKey: false };
    await page.route('**/api/admin/models', r => { if (r.request().method() === 'PUT') { mSub = r.request().postDataJSON(); const { apiKey: _k, ...rest } = mSub; mCfg = { ...rest, hasApiKey: !mSub.clearApiKey }; } return r.fulfill({ json: { config: mCfg } }); });
    await page.goto(`${BASE}/settings?section=admin`);
    await lbl(page, 'DeepSeek API Key').fill('ui-test-key');
    await lbl(page, '思考强度').selectOption('max');
    await lbl(page, '默认音色').selectOption('tide');
    await btn(page, '保存对话设置').click();
    await txt(page, 'DeepSeek 对话服务已保存。').waitFor();
    assert.deepEqual([
      mSub.modelId, mSub.apiKey, mSub.voiceId, mSub.reasoningEffort,
      await lbl(page, 'DeepSeek API Key').inputValue(), await page.getByRole('radio').count(),
    ], ['deepseek-flash', 'ui-test-key', 'tide', 'max', '', 0]);
    await lbl(page, '保存时删除密钥并停用对话服务').check(); assert.equal(await lbl(page, 'DeepSeek API Key').isDisabled(), true);
    await btn(page, '保存对话设置').click(); await page.getByRole('status').filter({ hasText: '密钥已删除' }).waitFor();
    assert.deepEqual([mSub.clearApiKey, mSub.apiKey], [true, '']);
  });

  for (const locale of ['zh-CN', 'en-US']) {
    const en = locale === 'en-US';
    await withPage({ role: 'admin', locale, viewport: { width: en ? 390 : 1280, height: 900 }, colorScheme: en ? 'dark' : 'light' }, async page => {
      let cfg = { enabled: false, environmentId: '', timeoutSeconds: 120, cpu: 1, memoryGB: 2, setupCommand: '', hasApiKey: false }, sub, tests = 0;
      await page.route('**/api/admin/sandbox', r => {
        if (r.request().method() === 'POST') { tests++; return r.fulfill({ json: { ok: true, output: 'Python: 2' } }); }
        if (r.request().method() === 'PUT') { sub = r.request().postDataJSON(); const { apiKey: _k, ...rest } = sub; cfg = { ...rest, hasApiKey: true }; }
        return r.fulfill({ json: { config: cfg } });
      });
      await page.goto(`${BASE}/settings?section=admin&adminSection=sandbox`);
      await lbl(page, en ? 'Railway environment ID' : 'Railway 环境 ID').fill('00000000-0000-4000-8000-000000000001');
      await lbl(page, 'Railway API Token').fill('sandbox_test_ui_key');
      await lbl(page, en ? 'Enable cloud execution' : '启用云端执行').check();
      const run = btn(page, en ? 'Test Python execution' : '测试 Python 执行'); assert.equal(await run.isDisabled(), true);
      await btn(page, en ? 'Save sandbox settings' : '保存沙盒设置').click(); await page.getByRole('status').waitFor();
      assert.deepEqual([sub.enabled, sub.apiKey, await lbl(page, 'Railway API Token').inputValue()], [true, 'sandbox_test_ui_key', '']);
      await run.click(); await txt(page, 'Python: 2').waitFor(); assert.equal(tests, 1); await assertNoOverflow(page);
    });
  }
});

test('虚拟通行密钥、手机设置、中止朗读与语音转写输入', { timeout: 180000 }, async () => {
  await withPage({ role: 'member', permissions: ['microphone'], launchArgs: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'], timeout: 10000 }, async page => {
    const hold = deferred();
    try {
      await page.route('**/api/voice/transcribe', async r => { const fd = await new Request(r.request().url(), { method: 'POST', headers: r.request().headers(), body: r.request().postDataBuffer() }).formData(); assert.ok(fd.get('file').size > 0); await hold.promise; await r.fulfill({ json: { text: '这是录音转写的文字' } }); });
      await page.goto(BASE); const input = page.getByRole('textbox', { name: '消息', exact: true });
      await input.fill('原来的草稿'); await btn(page, '语音输入').click(); await btn(page, '结束录音并识别').waitFor();
      await page.waitForFunction(() => document.querySelector('button[aria-label="结束录音并识别"]').title !== '0s');
      const req = page.waitForRequest('**/api/voice/transcribe'); await btn(page, '结束录音并识别').click(); await req;
      assert.equal(await btn(page, '发送').isDisabled(), true); hold.resolve();
      await page.waitForFunction(() => document.querySelector('.composer-shell textarea').value.includes('这是录音转写的文字'));
      assert.equal(await input.inputValue(), '原来的草稿\n这是录音转写的文字');
    } finally { hold.resolve(); }
  });

  const email = `test-devices-${Date.now()}@example.test`, password = 'Device-Test-2026!';
  await mongoose.connect('mongodb://127.0.0.1:27179/test');
  const user = await User.create({ email, password: await bcrypt.hash(password, 10) }), userId = user._id;
  await mongoose.connection.collection('usersettings').insertOne({ userId, permissions: { notifications: false, browser: false, externalTools: false } });
  const { insertedId: convId } = await mongoose.connection.collection('conversations').insertOne({
    userId, title: 'test 朗读会话', model: 'deepseek-flash', projectId: null, pinned: false, activeTaskId: null,
    settings: { memoryEnabled: true, disabledSkillIds: [] }, updatedAt: new Date(),
    messages: [{ id: crypto.randomUUID(), role: 'model', content: '这是一段测试朗读的回复。', type: 'text', createdAt: new Date() }],
  });
  try {
    await withPage({ role: email, password }, async (page, context) => {
      const cdp = await context.newCDPSession(page);
      await cdp.send('WebAuthn.enable');
      await cdp.send('WebAuthn.addVirtualAuthenticator', {
        options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
      });
      await page.goto(`${BASE}/settings?section=permissions`); await page.getByRole('textbox', { name: '通行密钥名称' }).fill('test 虚拟通行密钥');
      const reg = page.waitForResponse(r => r.url().endsWith('/api/auth/passkeys') && r.request().postDataJSON()?.action === 'registration-verify');
      await btn(page, '添加通行密钥').click(); assert.equal((await reg).status(), 200); await txt(page, 'test 虚拟通行密钥').waitFor();
      assert.equal((await context.request.delete(`${BASE}/api/auth/me`)).status(), 200);
      await page.goto(BASE); await btn(page, '使用通行密钥登录', false).click(); await page.getByRole('textbox', { name: '消息', exact: true }).waitFor();
      assert.equal((await (await context.request.get(`${BASE}/api/auth/me`)).json()).user.email, email);
      await page.goto(`${BASE}/settings?section=permissions`); await btn(page, '移除').click(); await btn(page, '确认移除').click();
      await txt(page, 'test 虚拟通行密钥').waitFor({ state: 'detached' });
      const exp = await (await context.request.post(`${BASE}/api/auth/passkeys`, { data: { action: 'registration-options', name: '过期' } })).json();
      await mongoose.connection.collection('authchallenges').updateOne({ _id: new mongoose.Types.ObjectId(exp.challengeId) }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
      const denied = await context.request.post(`${BASE}/api/auth/passkeys`, { data: { action: 'registration-verify', challengeId: exp.challengeId, response: {} } });
      assert.ok(denied.status() === 400 && /过期/.test((await denied.json()).error));
    });
    await withPage({ role: email, password, viewport: { width: 390, height: 844 } }, async page => {
      await page.goto(BASE); await page.getByRole('textbox', { name: '消息', exact: true }).waitFor();
      await btn(page, '打开对话列表').click(); await btn(page, '设置').click(); await page.waitForURL(/\/settings/);
      assert.ok((await page.locator('body').boundingBox()).width <= 390);
    });
    await withPage({ role: email, password }, async (page, context) => {
      const hold = deferred();
      await page.route('**/api/voice/speak', async r => { await hold.promise; await r.fulfill({ status: 503, json: { error: 'no voice' } }).catch(() => {}); });
      try {
        await context.addInitScript(id => localStorage.setItem('vrelay-current-conversation', id), String(convId));
        await page.goto(BASE); await page.getByRole('textbox', { name: '消息', exact: true }).waitFor();
        await btn(page, '朗读回复').click(); await btn(page, '停止朗读').waitFor();
        const aborted = page.waitForEvent('requestfailed', r => r.url().endsWith('/api/voice/speak'));
        await btn(page, '停止朗读').click(); await aborted; await btn(page, '朗读回复').waitFor();
      } finally { hold.resolve(); }
    });
    await withPage({ role: email, password }, async (page, context) => {
      await context.addInitScript(() => { Object.defineProperty(navigator.credentials, 'create', { configurable: true, value: () => Promise.reject(new DOMException('cancelled', 'NotAllowedError')) }); });
      await page.goto(`${BASE}/settings?section=permissions`); await page.getByRole('textbox', { name: '通行密钥名称' }).fill('test 已取消密钥');
      await btn(page, '添加通行密钥').click(); await page.getByRole('alert').filter({ hasText: /cancelled|取消|not allowed/i }).waitFor();
      assert.equal((await (await context.request.get(`${BASE}/api/auth/passkeys`)).json()).passkeys.length, 0);
    });
  } finally {
    for (const n of ['sessions', 'usersettings', 'passkeys', 'authchallenges', 'conversations', 'storedfiles', 'workspacedocuments']) await mongoose.connection.collection(n).deleteMany({ userId });
    await User.deleteOne({ _id: userId }); await mongoose.disconnect();
  }
});
