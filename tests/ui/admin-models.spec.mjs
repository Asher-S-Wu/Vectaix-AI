import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-chromium';
const base = 'http://localhost:3100';
test('管理员保存一个DeepSeek密钥、思考强度和对话音色', { timeout: 90000 }, async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 900 }, extraHTTPHeaders: { 'x-forwarded-for': '192.0.2.198' } });
  try {
    assert.equal((await context.request.post(`${base}/api/auth/login`, { data: { email: 'admin@example.test', password: 'Vrelay-Test-2026!' } })).status(), 200);
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let config = { baseUrl: 'https://api.deepseek.com', protocol: 'responses', modelId: 'deepseek-flash', displayName: 'Vectaix AI', maxOutputTokens: 32768, reasoningEffort: 'high', voiceId: 'stella', hasApiKey: false }, submitted;
    await page.route('**/api/admin/models', route => {
      if (route.request().method() === 'PUT') { submitted = route.request().postDataJSON(); const { apiKey: _key, ...values } = submitted; config = { ...values, hasApiKey: true }; }
      return route.fulfill({ json: { config } });
    });
    await page.goto(`${base}/settings?section=admin`);
    await page.getByLabel('DeepSeek API Key', { exact: true }).fill('ui-test-key');
    await page.getByLabel('思考强度', { exact: true }).selectOption('max');
    await page.getByLabel('默认音色', { exact: true }).selectOption('tide');
    await page.getByRole('button', { name: '保存对话设置', exact: true }).click();
    await page.getByText('DeepSeek 对话服务已保存。', { exact: true }).waitFor();
    assert.equal(submitted.modelId, 'deepseek-flash'); assert.equal(submitted.baseUrl, 'https://api.deepseek.com');
    assert.equal(submitted.apiKey, 'ui-test-key'); assert.equal(submitted.voiceId, 'tide'); assert.equal(submitted.reasoningEffort, 'max');
    assert.equal(await page.getByLabel('DeepSeek API Key', { exact: true }).inputValue(), '');
    assert.equal(await page.getByRole('radio').count(), 0); assert.deepEqual(errors, []);
  } finally { await context.close(); await browser.close(); }
});
