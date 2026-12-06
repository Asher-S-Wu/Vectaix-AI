import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { BASE, PNG, makeWav, deferred, assertNoOverflow, withPage, btn, lnk, heading, lbl, txt } from '../helpers/ui.mjs';

const wav24 = (s = 1) => makeWav(s, { sampleRate: 24000 });
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="768" height="512"><rect width="768" height="512" fill="#b6d9ee"/></svg>';
const adminAudio = run => withPage({ role: 'admin', reducedMotion: 'reduce', checkConsole: true, checkBuildError: true }, run);

test('ElevenLabs 与 MiniMax 语音合成/复刻及后台媒体配置安全提交', { timeout: 240000 }, async () => {
  const voiceA = { id: 'pa', profileId: 'pa', voiceId: 'a'.repeat(32), displayName: '测试音色甲', status: 'trained', languages: ['zh'] };
  const voiceB = { id: 'pb', profileId: 'pb', voiceId: 'b'.repeat(32), displayName: '测试音色乙', status: 'trained', languages: ['zh'] };
  await adminAudio(async page => {
    let submitted, deleted = false, saved; const hold = deferred();
    const gen = { id: 'el-g', generationId: 'el-g', model: 'eleven_multilingual_v2', voiceId: voiceB.voiceId, voiceName: voiceB.displayName, text: '我的声音配音验收', format: 'wav', sampleRate: 24000, speed: 1.1, stability: 0.6, similarityBoost: 0.75, style: 0, useSpeakerBoost: true, audioUrl: '/api/files/el-ui', createdAt: '2026-10-23T00:00:00Z' };
    await page.route('**/api/media/audio/elevenlabs/**', async r => {
      const req = r.request(), p = new URL(req.url()).pathname;
      if (p.endsWith('/voices')) return r.fulfill({ json: { success: true, voices: [voiceA, voiceB] } });
      if (p.endsWith('/generations') && req.method() === 'POST') { submitted = req.postDataJSON(); await hold.promise; return r.fulfill({ status: 201, json: { success: true, generation: gen } }); }
      if (req.method() === 'DELETE') { deleted = true; return r.fulfill({ json: { success: true } }); }
      return r.fulfill({ json: { success: true, generations: [] } });
    });
    await page.route('**/api/admin/media', r => { if (r.request().method() === 'PUT') saved = r.request().postDataJSON(); return r.fulfill({ json: { success: true, config: saved || {} } }); });
    await page.route('**/api/files/el-ui*', r => r.fulfill({ contentType: 'audio/wav', headers: new URL(r.request().url()).searchParams.has('download') ? { 'content-disposition': 'attachment; filename="elevenlabs-ui.wav"' } : {}, body: wav24() }));
    await page.goto(`${BASE}/settings?section=admin&adminSection=audio`);
    assert.deepEqual([await page.getByRole('navigation', { name: '媒体工作区' }).getByRole('button').count(), await page.getByRole('main').locator('h1').count()], [3, 1]);
    await heading(page, '语音合成').waitFor(); assert.match(await page.title(), /Vectaix AI/);
    await lbl(page, '搜索音色').fill('乙'); assert.equal(await btn(page, /^测试音色甲/, false).count(), 0);
    await btn(page, /^测试音色乙/, false).click(); assert.equal(await btn(page, /^测试音色乙/, false).getAttribute('aria-pressed'), 'true');
    await lbl(page, '搜索音色').fill('未匹配'); await txt(page, '没有找到匹配的声音。').waitFor();
    await lbl(page, '搜索音色').fill(''); await page.reload();
    assert.equal(await btn(page, /^测试音色乙/, false).getAttribute('aria-pressed'), 'true');
    await lbl(page, '配音文本').fill(gen.text);
    await lbl(page, '音频格式').selectOption('wav');
    await lbl(page, '采样率').selectOption('24000');
    await lbl(page, '语速').fill('1.1');
    await lbl(page, '稳定度').fill('0.6');
    await btn(page, '设为全平台默认参数').click();
    await txt(page, '已保存为全平台媒体默认参数').waitFor();
    const params = { model: 'eleven_multilingual_v2', voiceId: voiceB.voiceId, format: 'wav', sampleRate: 24000, speed: 1.1, stability: 0.6, similarityBoost: 0.75, style: 0, useSpeakerBoost: true };
    assert.deepEqual(saved.audio, { provider: 'elevenlabs', ...params });
    try {
      const disp = page.waitForRequest(r => r.url().endsWith('/elevenlabs/generations') && r.method() === 'POST');
      await btn(page, '生成语音').click(); await disp; await btn(page, '正在生成').waitFor();
      assert.deepEqual([submitted, await page.getByRole('tab', { name: '声音复刻', exact: true }).isDisabled()], [{ ...params, text: gen.text }, true]);
      hold.resolve();
      const audio = lbl(page, `${voiceB.displayName} 生成的语音`); await audio.waitFor();
      await audio.evaluate(async el => { await el.play(); el.pause(); });
      const dl = page.waitForEvent('download'); await lnk(page, '下载音频').click(); assert.equal((await dl).suggestedFilename(), 'elevenlabs-ui.wav');
      await page.screenshot({ path: path.join(os.tmpdir(), 'vrelay-el.png'), fullPage: true });
      await btn(page, '删除记录').click(); await btn(page.getByRole('alertdialog'), '删除').click();
      await audio.waitFor({ state: 'detached' }); assert.equal(deleted, true);
      await page.setViewportSize({ width: 390, height: 844 }); await assertNoOverflow(page);
    } finally { hold.resolve(); }
  });

  await adminAudio(async page => {
    const custom = { id: 'el-p', profileId: 'el-p', voiceId: 'c'.repeat(32), displayName: '我的测试声音', status: 'verification_required', languages: ['zh'] };
    let submitted, previewed, removed = false;
    await page.route('**/api/media/audio/elevenlabs/**', async r => {
      const req = r.request(), p = new URL(req.url()).pathname;
      if (p.endsWith('/voices') && req.method() === 'POST') { submitted = req.postDataBuffer().toString('latin1'); return r.fulfill({ status: 201, json: { success: true, voice: custom } }); }
      if (p.endsWith('/voices')) return r.fulfill({ json: { success: true, voices: [] } });
      if (p.endsWith('/preview')) { previewed = req.postDataJSON(); return r.fulfill({ contentType: 'audio/wav', body: wav24() }); }
      if (p.endsWith('/el-p') && req.method() === 'GET') return r.fulfill({ json: { success: true, voice: { ...custom, status: 'trained' } } });
      if (req.method() === 'DELETE') { removed = true; return r.fulfill({ json: { success: true } }); }
      return r.fulfill({ json: { success: true, generations: [] } });
    });
    await page.addInitScript(() => localStorage.setItem('vrelay_ui_elevenlabsAudioVoice_v1', 'd'.repeat(32)));
    await page.goto(`${BASE}/settings?section=admin&adminSection=audio`);
    await txt(page, '先复刻一个声音，即可在这里选择并生成配音。').waitFor();
    assert.deepEqual([await btn(page, '生成语音').isDisabled(), await page.evaluate(() => localStorage.getItem('vrelay_ui_elevenlabsAudioVoice_v1'))], [true, null]);
    await btn(page, '复刻声音').click(); await lbl(page, '音色名称').fill(custom.displayName);
    await lbl(page, '声音样本').setInputFiles({ name: 'voice.wav', mimeType: 'audio/wav', buffer: wav24(10) });
    assert.equal(await btn(page, '创建音色').isDisabled(), true);
    await page.getByRole('checkbox', { name: '我拥有这段录音的使用权，并已获得声音本人的授权。', exact: true }).check();
    await btn(page, '创建音色').click(); await btn(page, /^我的测试声音/, false).waitFor();
    assert.ok(/name="displayName"/.test(submitted) && /name="sample"; filename="voice.wav"/.test(submitted) && /name="consentConfirmed"\r\n\r\ntrue/.test(submitted));
    await page.getByRole('tab', { name: '文字配音', exact: true }).click();
    await btn(page, '刷新状态').click(); await txt(page, '可用').waitFor();
    await btn(page, /^我的测试声音/, false).click(); await btn(page, '试听 我的测试声音').click();
    await lbl(page, '音色试听').waitFor(); assert.deepEqual(previewed, { voiceId: custom.voiceId });
    await btn(page, '删除音色').click(); await btn(page.getByRole('alertdialog'), '删除').click();
    await btn(page, /^我的测试声音/, false).waitFor({ state: 'detached' }); assert.equal(removed, true);
  });

  await adminAudio(async page => {
    const sys = { profileId: 'builtin:Chinese (Mandarin)_News_Anchor', voiceId: 'Chinese (Mandarin)_News_Anchor', displayName: '新闻女声', description: '专业播音腔的中年女声', status: 'trained', languages: ['zh'], builtin: true };
    const plain = { profileId: 'builtin:male-qn-qingse', voiceId: 'male-qn-qingse', displayName: '青涩青年音色', description: '', status: 'trained', languages: [], builtin: true };
    const cloned = { id: 'mm-p', profileId: 'mm-p', voiceId: 'Vrelay0123456789abcdef', displayName: '我的 MiniMax 声音', status: 'pending_activation', expiresAt: '2026-11-10T00:00:00Z', languages: [] };
    let generated, cloneForm, saved, previewed;
    await page.route('**/api/media/audio/minimax/**', async r => {
      const req = r.request(), p = new URL(req.url()).pathname;
      if (p.endsWith('/voices') && req.method() === 'POST') { cloneForm = req.postDataBuffer().toString('latin1'); return r.fulfill({ status: 201, json: { success: true, voice: cloned } }); }
      if (p.endsWith('/voices')) return r.fulfill({ json: { success: true, voices: [sys, plain] } });
      if (p.endsWith('/preview')) { previewed = req.postDataJSON(); return r.fulfill({ contentType: 'audio/wav', body: wav24() }); }
      if (p.endsWith('/generations') && req.method() === 'POST') { generated = req.postDataJSON(); return r.fulfill({ status: 201, json: { success: true, generation: { id: 'mm-g', generationId: 'mm-g', ...generated, voiceName: sys.displayName, audioUrl: '/api/files/mm-ui', createdAt: '2026-11-03T00:00:00Z' } } }); }
      return r.fulfill({ json: { success: true, generations: [] } });
    });
    await page.route('**/api/media/audio/elevenlabs/**', r => r.fulfill({ json: { success: true, voices: [], generations: [] } }));
    await page.route('**/api/files/mm-ui*', r => r.fulfill({ contentType: 'audio/wav', body: wav24() }));
    await page.route('**/api/admin/media', r => { if (r.request().method() === 'PUT') saved = r.request().postDataJSON(); return r.fulfill({ json: { config: {} } }); });
    await page.goto(`${BASE}/settings?section=admin&adminSection=audio`);
    await page.getByRole('radio', { name: 'MiniMax', exact: true }).click();
    await txt(page, sys.description).waitFor(); await lbl(page, '搜索音色').fill('播音'); await btn(page, /^新闻女声/, false).click();
    await lbl(page, '配音文本').fill('今天很开心(laughs)。');
    await lbl(page, '情绪').selectOption('happy');
    await lbl(page, '音效').selectOption('robotic');
    await lbl(page, '语言增强').selectOption('Chinese,Yue');
    await lbl(page, '语调').fill('3');
    await lbl(page, '音频格式').selectOption('wav');
    assert.equal(await lbl(page, '比特率').count(), 0);
    const params = { model: 'speech-2.8-hd', voiceId: sys.voiceId, format: 'wav', sampleRate: 32000, bitrate: 128000, speed: 1, volume: 1, pitch: 3, emotion: 'happy', languageBoost: 'Chinese,Yue', soundEffect: 'robotic', textNormalization: 'off' };
    await btn(page, '设为全平台默认参数').click(); await txt(page, '已保存为全平台媒体默认参数').waitFor();
    assert.deepEqual(saved, { audioProvider: 'minimax', minimaxAudio: { provider: 'minimax', ...params } });
    await btn(page, '生成语音').click(); await lbl(page, `${sys.displayName} 生成的语音`).waitFor();
    assert.deepEqual(generated, { ...params, text: '今天很开心(laughs)。' });
    await page.getByRole('tab', { name: '声音复刻', exact: true }).click();
    await lbl(page, '音色名称').fill(cloned.displayName); await lbl(page, '声音样本').setInputFiles({ name: 'voice.wav', mimeType: 'audio/wav', buffer: wav24(10) });
    await page.getByRole('checkbox', { name: /^降噪处理/ }).check();
    await page.getByRole('checkbox', { name: '我拥有这段录音的使用权，并已获得声音本人的授权。', exact: true }).check();
    await btn(page, '创建音色').click(); await btn(page, /^我的 MiniMax 声音/, false).waitFor();
    assert.ok(/name="needNoiseReduction"\r\n\r\ntrue/.test(cloneForm) && /name="needVolumeNormalization"\r\n\r\nfalse/.test(cloneForm));
    await btn(page, '试听 我的 MiniMax 声音').click(); await lbl(page, '音色试听').waitFor();
    assert.deepEqual(previewed, { voiceId: cloned.voiceId }); await page.reload();
    assert.equal(await page.getByRole('radio', { name: 'MiniMax', exact: true }).getAttribute('aria-checked'), 'true');

    let cfg = (await (await page.request.get(`${BASE}/api/admin/media`)).json()).config, sub;
    await page.route('**/api/admin/media', r => {
      if (r.request().method() === 'PUT') { sub = r.request().postDataJSON(); const strip = s => { const { apiKey: _k, ...rest } = s; return { ...rest, hasApiKey: true }; }; cfg = { ...sub, audio: strip(sub.audio), minimaxAudio: strip(sub.minimaxAudio) }; }
      return r.fulfill({ json: { config: cfg } });
    });
    await page.goto(`${BASE}/settings?section=admin&adminSection=media`);
    const elSec = page.locator('details').filter({ has: page.locator('summary').filter({ hasText: 'ElevenLabs 语音服务' }) });
    await elSec.locator('summary').click(); await lbl(elSec, 'API Key').fill('ui-el-key');
    assert.equal(await lbl(elSec, 'API 地址').inputValue(), 'https://api.elevenlabs.io');
    await elSec.getByRole('checkbox', { name: '启用', exact: true }).check(); await btn(page, '保存媒体设置').click();
    await txt(page, '媒体设置已保存，所有用户的 Vectaix AI 将使用这些服务。').waitFor();
    assert.ok(sub.audio.apiKey === 'ui-el-key' && cfg.audio.hasApiKey && !JSON.stringify(cfg).includes('ui-el-key'));
    await page.reload(); await elSec.locator('summary').click(); assert.equal(await lbl(elSec, 'API Key').inputValue(), '');
    const mmSec = page.locator('details').filter({ has: page.locator('summary').filter({ hasText: 'MiniMax 语音服务' }) });
    await mmSec.locator('summary').click();
    assert.deepEqual([await lbl(mmSec, 'API 地址').inputValue(), await lbl(mmSec, 'API 地址').isEditable()], ['https://api.minimax.cn', false]);
    await lbl(mmSec, 'API Key').fill('ui-mm-key'); await mmSec.getByRole('checkbox', { name: '启用', exact: true }).check();
    await lbl(mmSec, '默认音色 ID').fill('male-qn-qingse'); await lbl(mmSec, '情绪').selectOption('calm');
    await btn(page, '保存媒体设置').click(); await txt(page, '媒体设置已保存，所有用户的 Vectaix AI 将使用这些服务。').waitFor();
    assert.deepEqual([
      Object.hasOwn(sub, 'audioProvider'), sub.minimaxAudio.apiKey, sub.minimaxAudio.voiceId,
      sub.minimaxAudio.emotion, sub.minimaxAudio.provider, sub.audio.provider,
    ], [false, 'ui-mm-key', 'male-qn-qingse', 'calm', 'minimax', 'elevenlabs']);
  });
});

test('图片页 1～4 张整组生成、自定义下拉键盘交互、普通用户 Media 与深链接鉴权', { timeout: 240000 }, async () => {
  await withPage({ role: 'admin' }, async (page, context) => {
    assert.equal((await context.request.put(`${BASE}/api/admin/media`, { data: { image: { enabled: false, baseUrl: 'https://1.1.1.1/v1/images' } } })).status(), 200);
    let hold = deferred(), submitted;
    await page.route('**/api/files/ui-image-*', r => r.fulfill({ contentType: 'image/svg+xml', body: svg }));
    await page.route('**/api/media/image', async r => { submitted = r.request().postDataJSON(); await hold.promise; await r.fulfill({ json: { success: true, results: Array.from({ length: submitted.count }, (_, i) => submitted.count === 4 && i === 1 ? { success: false, message: '测试图片未通过审核' } : { success: true, fileId: `ui-image-${i}`, url: `/api/files/ui-image-${i}` }) } }); });
    await page.goto(`${BASE}/settings?section=admin&adminSection=image`);
    await page.getByLabel('图片描述').fill('风景'); assert.equal(await page.locator('select').count(), 0);
    for (const count of [1, 2, 3, 4]) {
      hold = deferred(); await lbl(page, '图片数量').click(); await page.getByRole('option', { name: `${count} 张`, exact: true }).click();
      const disp = page.waitForRequest(r => r.url().endsWith('/api/media/image') && r.method() === 'POST');
      await page.locator('button[type="submit"]').click(); await disp; await page.locator('[aria-busy="true"]').waitFor();
      assert.deepEqual([submitted.count, await page.locator('[aria-busy="true"] > div').count(), await lbl(page, '图片数量').isDisabled(), await lnk(page, '下载').count()], [count, count, true, 0]);
      hold.resolve(); await page.locator('[aria-busy="false"]').waitFor();
      assert.equal(await lnk(page, '下载').count(), count === 4 ? 3 : count);
    }
    await txt(page, '测试图片未通过审核').waitFor(); await btn(page, '放大').first().click(); await page.keyboard.press('Escape');
    await btn(page, '设为全平台默认参数').click(); await txt(page, '已保存为全平台媒体默认参数').waitFor();
    assert.equal((await (await context.request.get(`${BASE}/api/admin/media`)).json()).config.image.count, 4);
    await page.setViewportSize({ width: 390, height: 844 }); await assertNoOverflow(page);
    const xs = await page.locator('[aria-busy="false"] > div').evaluateAll(items => items.map(i => i.getBoundingClientRect().x));
    assert.ok(xs.every(x => x === xs[0]));

    await page.setViewportSize({ width: 1280, height: 900 });
    await context.request.put(`${BASE}/api/settings`, { data: { appearance: { themeMode: 'system', fontSize: 'medium', completionSoundVolume: 50 } } });
    await page.goto(`${BASE}/settings?section=general`);
    const theme = page.locator('input[name="themeMode"]').locator('xpath=following-sibling::button[1]');
    await theme.focus(); await page.keyboard.press('ArrowDown'); await page.getByRole('option').first().waitFor();
    await page.keyboard.press('End'); await page.keyboard.press('Enter');
    assert.equal(await page.locator('input[name="themeMode"]').inputValue(), 'dark');
    await btn(page, '保存外观').click(); await txt(page, '已保存').waitFor();
    await theme.click(); await page.keyboard.press('Escape'); assert.deepEqual([await page.getByRole('listbox').count(), await theme.evaluate(el => el === document.activeElement)], [0, true]);
    await theme.click(); await page.keyboard.press('Tab'); assert.equal(await page.getByRole('listbox').count(), 0);

    const name = `菜单验收-${Date.now()}`;
    const projRes = await context.request.post(`${BASE}/api/projects`, { data: { name } });
    assert.equal(projRes.status(), 201);
    const projectId = (await projRes.json()).project?._id;
    let uploadedId;
    try {
      await page.goto(`${BASE}/settings?section=files`);
      const uploaded = page.waitForResponse(r => r.url().endsWith('/api/library/upload') && r.request().method() === 'POST');
      await lbl(page, '上传文件').setInputFiles({ name: `${name}.txt`, mimeType: 'text/plain', buffer: Buffer.from('test') });
      uploadedId = (await (await uploaded).json()).files?.[0]?.fileId;
      await page.getByRole('checkbox', { name: `选择 ${name}.txt`, exact: true }).check();
      await btn(page, '复制到项目').click();
      const dlg = page.locator('dialog[open]');
      await dlg.waitFor();
      assert.equal(await btn(dlg, '保存').isDisabled(), true);
      await dlg.locator('form').evaluate(f => f.requestSubmit());
      await page.getByRole('listbox').waitFor();
      await page.getByRole('option', { name, exact: true }).click();
      await btn(dlg, '保存').click();
      await dlg.waitFor({ state: 'hidden' });
    } finally {
      if (uploadedId) await context.request.delete(`${BASE}/api/library`, { data: { fileIds: [uploadedId] } });
      if (projectId) await context.request.delete(`${BASE}/api/projects/${projectId}`);
    }
    await page.goto(`${BASE}/settings?section=backups`);
    await lbl(page, '备份周期').click(); await page.getByRole('option', { name: '每周', exact: true }).click();
    await lbl(page, '星期').click(); await page.getByRole('option', { name: '星期三', exact: true }).click();
    assert.deepEqual([await lbl(page, '星期').textContent(), await page.locator('select').count()], ['星期三', 0]);
  });

  await withPage({ role: 'member', viewport: { width: 1366, height: 900 }, reducedMotion: 'reduce', checkAppError: true }, async (page, context) => {
    let images = [], generated;
    await page.route('**/api/media/capabilities', r => r.fulfill({ json: { image: true, elevenlabs: true } }));
    await page.route('**/api/media/image/history', r => r.fulfill({ json: { images, nextCursor: null } }));
    await page.route('**/api/media/image/history/user-image', r => { images = []; return r.fulfill({ json: { success: true } }); });
    await page.route('**/api/media/image', r => { generated = r.request().postDataJSON(); images = [{ fileId: 'user-image', url: '/api/files/user-image', name: 'image.png', createdAt: '2026-10-26T00:00:00Z' }]; return r.fulfill({ json: { success: true, results: [{ success: true, fileId: 'user-image', url: '/api/files/user-image' }] } }); });
    await page.route('**/api/files/user-image*', r => r.fulfill({ contentType: 'image/png', body: PNG }));
    await page.goto(BASE); await lnk(page, '媒体创作').click(); await heading(page, '把想法变成画面与声音').waitFor();
    assert.deepEqual([new URL(page.url()).pathname, await lnk(page, '管理后台').count()], ['/media', 0]);
    await lnk(page, /描述画面生成图片/, false).click(); await lbl(page, '图片描述').fill('一只绿色的Vectaix AI小助手');
    assert.equal(await btn(page, '设为全平台默认参数').count(), 0);
    const history = page.getByRole('region', { name: '图片记录', exact: true });
    await btn(page, '生成图片').last().click(); await btn(history, '删除图片').waitFor();
    assert.equal(generated.prompt, '一只绿色的Vectaix AI小助手');
    await btn(history, '删除图片').click(); await btn(page.getByRole('alertdialog'), '删除').click();
    await page.locator('img[src="/api/files/user-image"]').first().waitFor({ state: 'detached' });
    await btn(page, '生成图片').last().click(); await btn(history, '删除图片').waitFor(); await page.reload();
    await btn(history, '删除图片').click(); await btn(page.getByRole('alertdialog'), '删除').click();
    await btn(history, '删除图片').waitFor({ state: 'detached' });
    await lnk(page, '我的文件').click(); await heading(page, '文件').waitFor();
    await lnk(page, '返回媒体创作').click(); await lbl(page, '图片描述').waitFor();
    await page.setViewportSize({ width: 390, height: 844 }); await assertNoOverflow(page);
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.route('**/api/media/audio/elevenlabs/voices', r => r.fulfill({ json: { success: true, voices: [{ profileId: 'builtin:George', voiceId: 'JBFqnCBsd6RMkjVDRZzb', displayName: 'George', status: 'trained', builtin: true }] } }));
    await page.goto(`${BASE}/media/audio`); await btn(page, /^George/, false).click(); await lbl(page, '配音文本').fill('这是我的配音');
    assert.deepEqual([
      await btn(page, '生成语音').isEnabled(),
      await btn(page, '设为全平台默认参数').count(),
      (await context.request.get(`${BASE}/api/media/audio/elevenlabs/voices`)).status(),
      (await context.request.get(`${BASE}/api/media/audio/elevenlabs/generations`)).status(),
      (await context.request.get(`${BASE}/api/admin/media`)).status(),
    ], [true, 0, 200, 200, 403]);
    await page.setViewportSize({ width: 390, height: 844 }); await page.emulateMedia({ colorScheme: 'dark' }); await assertNoOverflow(page);
    await page.goto(`${BASE}/settings?section=admin&adminSection=media`); assert.equal(new URL(page.url()).pathname, '/');
  });

  await withPage({ role: null }, async page => {
    await page.goto(`${BASE}/media/audio`); assert.equal(new URL(page.url()).pathname, '/');
    await heading(page, '登录 Vectaix AI').waitFor();
  });
});
