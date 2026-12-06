import assert from 'node:assert/strict';
import { mkdir, readdir } from 'node:fs/promises';
import test from 'node:test';
import { chromium } from 'playwright-chromium';
import { BASE, assertNoOverflow, loginContext, withPage, btn, heading, lbl, txt } from '../helpers/ui.mjs';

const themeKey = 'vrelay_ui_themeMode';
const screenshots = 'logs/i18n-screenshots';
const i18nPage = (opts, run) => withPage({ viewport: { width: 1360, height: 920 }, timeout: 15000, navTimeout: 30000, ...opts }, run);

test('中英文识别切换、全站英文覆盖、主题实时切换与减少动态效果', { timeout: 240000 }, async () => {
  for (const locale of ['zh-CN', 'en-US']) {
    const en = locale === 'en-US';
    await i18nPage({ role: null, locale }, async page => {
      await page.goto(BASE);
      await heading(page, en ? 'Sign in to Vectaix AI' : '登录 Vectaix AI').waitFor();
      assert.equal(await page.locator('html').getAttribute('lang'), locale);
      const { status, payload } = await page.evaluate(async () => { const r = await fetch('/api/admin/models'); return { status: r.status, payload: await r.json() }; });
      assert.deepEqual([status, /[\p{Script=Han}]/u.test(payload.error)], [403, !en]);
      await btn(page.getByRole('group', { name: en ? 'Interface language' : '界面语言' }), en ? '中文' : 'English').click();
      await page.reload();
      await heading(page, en ? '登录 Vectaix AI' : 'Sign in to Vectaix AI').waitFor();
      assert.equal(await page.locator('html').getAttribute('lang'), en ? 'zh-CN' : 'en-US');
    });
  }

  await i18nPage({ role: null, locale: 'en-US', reducedMotion: 'reduce' }, async page => {
    await page.goto(BASE);
    await page.getByRole('textbox', { name: 'Email', exact: true }).fill('admin@example.test');
    await lbl(page, 'Password').fill('Vrelay-Test-2026!');
    await btn(page, 'Sign in').click();
    await txt(page.locator('.toast-text'), 'Signed in').waitFor();
    await btn(page, 'Switch to 中文', false).click();
    await txt(page.locator('.toast-text'), '登录成功').waitFor();
  });

  await mkdir(screenshots, { recursive: true });
  await i18nPage({ role: 'admin', locale: 'en-US', colorScheme: 'light', reducedMotion: 'reduce' }, async (page, context) => {
    const filename = `保留中文用户文件-${Date.now()}.txt`;
    const up = await context.request.post(`${BASE}/api/library/upload`, { multipart: { files: { name: filename, mimeType: 'text/plain', buffer: Buffer.from('user content') } } });
    assert.equal(up.status(), 200);
    const file = (await up.json()).files[0];
    try {
      const routes = [
        '/', '/settings?section=admin',
        ...['skills', 'media', 'image', 'audio', 'users'].map(s => `/settings?section=admin&adminSection=${s}`),
        ...['general', 'assistant', 'connections', 'browser', 'files', 'backups', 'permissions'].map(s => `/settings?section=${s}`),
      ];
      for (const route of routes) {
        await page.goto(BASE + route);
        await page.getByRole('main').first().waitFor();
        await page.waitForLoadState('networkidle');
        const han = await page.locator('body').innerText();
        let uiText = han;
        if (route === '/settings?section=files') {
          const lib = await (await context.request.get(`${BASE}/api/library`)).json();
          const userNames = [...new Set([...lib.files, ...lib.folders].map(i => i.name))];
          uiText = userNames.reduce((t, n) => t.replaceAll(n, ''), han);
          assert.ok(await txt(page, filename).count() > 0);
        }
        assert.equal(/[\p{Script=Han}]/u.test(uiText.replaceAll('中文', '').replaceAll('Vectaix AI', '')), false, `${route}: ${han}`);
        await assertNoOverflow(page, route);
      }
      await page.goto(BASE); await page.getByRole('textbox', { name: 'Message', exact: true }).fill('保留用户写下的中文内容');
      await btn(page, 'Switch to 中文', false).click();
      assert.equal(await page.getByRole('textbox', { name: '消息', exact: true }).inputValue(), '保留用户写下的中文内容');
      await page.setViewportSize({ width: 390, height: 844 }); await btn(page, '切换为 English', false).click();
      for (const r of ['/', '/settings?section=admin', '/settings?section=admin&adminSection=media', '/settings?section=general']) { await page.goto(BASE + r); await page.waitForLoadState('networkidle'); await assertNoOverflow(page, r); }
    } finally { assert.equal((await context.request.delete(`${BASE}/api/library`, { data: { fileIds: [file.fileId] } })).status(), 200); }
  });

  await i18nPage({ role: 'admin', locale: 'en-US', colorScheme: 'dark', reducedMotion: 'reduce' }, async (page, context) => {
    await context.request.put(`${BASE}/api/settings`, { data: { appearance: { themeMode: 'system' } } });
    for (const r of ['/', '/settings?section=admin', '/settings?section=general', '/settings?section=admin&adminSection=audio']) {
      await page.goto(BASE + r); await page.waitForFunction(() => document.documentElement.classList.contains('dark-mode'));
      await page.emulateMedia({ colorScheme: 'light' }); await page.waitForFunction(() => !document.documentElement.classList.contains('dark-mode'));
      assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), 'light');
      await page.emulateMedia({ colorScheme: 'dark' }); await page.waitForFunction(() => document.documentElement.classList.contains('dark-mode'));
    }
    const setTheme = async label => {
      await page.goto(`${BASE}/settings?section=general`);
      await lbl(page, 'Theme').click();
      await page.getByRole('option', { name: label, exact: true }).click();
      await btn(page, 'Save appearance').click();
    };
    await setTheme('Light'); await page.waitForFunction(() => !document.documentElement.classList.contains('dark-mode'));
    assert.equal(await page.evaluate(k => localStorage.getItem(k), themeKey), 'light');
    await setTheme('System'); await page.waitForFunction(() => document.documentElement.classList.contains('dark-mode'));
    assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#111815');
    await context.request.put(`${BASE}/api/settings`, { data: { appearance: { themeMode: 'dark' } } });
    await page.evaluate(k => localStorage.removeItem(k), themeKey); await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(`${BASE}/settings?section=admin`); await page.waitForFunction(() => document.documentElement.classList.contains('dark-mode'));
    await context.request.put(`${BASE}/api/settings`, { data: { appearance: { themeMode: 'system' } } });

    await page.goto(`${BASE}/settings?section=general`);
    await btn(page.getByRole('navigation', { name: 'Settings categories' }), 'Assistant').click();
    await heading(page, 'Assistant').waitFor();
    const d = await page.evaluate(() => {
      const el = Object.assign(document.createElement('span'), { className: 'animate-spin' });
      document.body.append(el);
      const s = getComputedStyle(el);
      const out = { d: parseFloat(s.animationDuration), i: s.animationIterationCount, sc: getComputedStyle(document.documentElement).scrollBehavior };
      el.remove();
      return out;
    });
    assert.ok(d.d <= 0.001 && d.i === '1' && d.sc !== 'smooth');
  });
});

test('逐页检查全部前后台页面与七项设置在桌面浅色与手机深色下的渲染与权限', { timeout: 240000 }, async () => {
  const pages = (await readdir(new URL('../../app', import.meta.url), { recursive: true })).filter(n => n === 'page.js' || n.endsWith('/page.js')).map(n => `/${n.replace(/\([^/]+\)\//g, '').replace(/(^|\/)page\.js$/, '')}`).filter(r => r !== '/settings').sort();
  const routes = [...pages, ...['general', 'assistant', 'connections', 'browser', 'files', 'backups', 'permissions'].map(s => `/settings?section=${s}`), ...['models', 'skills', 'sandbox', 'media', 'image', 'audio', 'users'].map(s => `/settings?section=admin&adminSection=${s}`)];
  const browser = await chromium.launch(); let checked = 0;
  try {
    for (const [idx, viewport, colorScheme] of [[0, { width: 1440, height: 1000 }, 'light'], [1, { width: 390, height: 844 }, 'dark']]) {
      const contexts = {};
      for (const [rIdx, role] of ['member', 'admin'].entries()) {
        const ctx = await browser.newContext({ locale: 'zh-CN', viewport, colorScheme, reducedMotion: 'reduce', extraHTTPHeaders: { 'x-forwarded-for': `192.0.2.${220 + idx * 2 + rIdx}` } });
        await loginContext(ctx, role); contexts[role] = ctx;
      }
      try {
        for (const route of routes) {
          const page = await contexts[route.startsWith('/settings?section=admin') ? 'admin' : 'member'].newPage(), errors = [];
          page.on('pageerror', e => errors.push(e.message));
          const res = await page.goto(`${BASE}${route}`, { waitUntil: 'networkidle' });
          assert.deepEqual([res.status(), new URL(page.url()).pathname], [200, route.split('?')[0]], route);
          assert.match(await page.title(), /Vectaix AI/);
          if (idx === 1 && route === '/settings?section=general') await btn(page, /^通用/, false).click();
          await page.getByRole('heading').first().waitFor({ state: 'visible' });
          assert.deepEqual([await txt(page, 'Application error:', false).count(), errors], [0, []], route);
          await assertNoOverflow(page, `${route} @${viewport.width}`);
          if (route.startsWith('/settings?section=admin')) assert.equal(await page.getByRole('navigation', { name: '后台管理', exact: true }).count(), 1);
          if (route.startsWith('/media')) assert.equal(await page.getByRole('navigation', { name: '工作空间', exact: true }).count(), 1);
          checked++; await page.close();
        }
      } finally { await Promise.all(Object.values(contexts).map(c => c.close())); }
    }
    assert.equal(checked, routes.length * 2);
  } finally { await browser.close(); }
});
