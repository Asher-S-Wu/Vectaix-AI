import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-chromium';
const base = 'http://localhost:3100';
test('录音识别后追加到草稿，识别期间不能误发消息', { timeout: 90000 }, async () => {
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const context = await browser.newContext({ locale: 'zh-CN', permissions: ['microphone'], viewport: { width: 1280, height: 900 }, extraHTTPHeaders: { 'x-forwarded-for': '192.0.2.197' } });
  let release;
  try {
    assert.equal((await context.request.post(`${base}/api/auth/login`, { data: { email: 'member@example.test', password: 'Vrelay-Test-2026!' } })).status(), 200);
    const page = await context.newPage(), errors = [];
    page.setDefaultTimeout(10000);
    page.on('pageerror', error => errors.push(error.message));
    const pending = new Promise(resolve => { release = resolve; });
    await page.route('**/api/voice/transcribe', async route => {
      assert.match(route.request().headers()['x-credit-operation-id'], /^[\w-]{36}$/);
      const form = await new Request(route.request().url(), { method: 'POST', headers: route.request().headers(), body: route.request().postDataBuffer() }).formData();
      assert.ok(form.get('file').size > 0);
      await pending;
      await route.fulfill({ json: { text: '这是录音转写的文字' } });
    });
    await page.goto(base);
    const input = page.getByRole('textbox', { name: '消息', exact: true });
    await input.fill('原来的草稿');
    await page.getByRole('button', { name: '语音输入', exact: true }).click();
    await page.getByRole('button', { name: '结束录音并识别', exact: true }).waitFor();
    await page.waitForFunction(() => document.querySelector('button[aria-label="结束录音并识别"]').title !== '0s');
    const request = page.waitForRequest('**/api/voice/transcribe');
    await page.getByRole('button', { name: '结束录音并识别', exact: true }).click(); await request;
    assert.equal(await page.getByRole('button', { name: '发送', exact: true }).isDisabled(), true);
    release();
    await page.waitForFunction(() => document.querySelector('.composer-shell textarea').value.includes('这是录音转写的文字'));
    assert.equal(await input.inputValue(), '原来的草稿\n这是录音转写的文字');
    assert.deepEqual(errors, []);
  } finally { release?.(); await context.close(); await browser.close(); }
});
