import assert from 'node:assert/strict';
import { chromium } from 'playwright-chromium';
import { PNG, makeWav, deferred } from './api.mjs';

export const BASE = process.env.UI_TEST_BASE_URL || 'http://localhost:3100';
export const PASSWORD = 'Vrelay-Test-2026!';
export { PNG, makeWav, deferred };

let ipSeq = 10;

export const btn = (root, name, exact = true) => root.getByRole('button', { name, exact });
export const lnk = (root, name, exact = true) => root.getByRole('link', { name, exact });
export const heading = (root, name, extra = {}) => root.getByRole('heading', { name, exact: true, ...extra });
export const lbl = (root, name) => root.getByLabel(name, { exact: true });
export const txt = (root, text, exact = true) => root.getByText(text, { exact });

export async function loginContext(context, roleOrEmail = 'admin', password = PASSWORD) {
  const email = roleOrEmail.includes('@') ? roleOrEmail : `${roleOrEmail}@example.test`;
  const res = await context.request.post(`${BASE}/api/auth/login`, { data: { email, password } });
  assert.equal(res.status(), 200, `${email} sign-in`);
}

export async function assertNoOverflow(page, msg) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), msg || `Horizontal overflow at ${page.url()}`);
}

export async function withPage(opts, run) {
  if (typeof opts === 'function') { run = opts; opts = {}; }
  const {
    role = 'admin', password = PASSWORD, ip = `192.0.2.${(ipSeq++ % 200) + 10}`, locale = 'zh-CN',
    viewport = { width: 1280, height: 900 }, reducedMotion, colorScheme, permissions, launchArgs,
    headers = {}, checkConsole = false, checkBuildError = false, checkAppError = false, timeout, navTimeout,
  } = opts;
  const browser = await chromium.launch(launchArgs ? { args: launchArgs } : undefined);
  const context = await browser.newContext({
    locale, viewport,
    ...(reducedMotion ? { reducedMotion } : {}), ...(colorScheme ? { colorScheme } : {}), ...(permissions ? { permissions } : {}),
    extraHTTPHeaders: { 'x-forwarded-for': ip, ...headers },
  });
  if (timeout) context.setDefaultTimeout(timeout);
  if (navTimeout) context.setDefaultNavigationTimeout(navTimeout);
  try {
    if (role) await loginContext(context, role, password);
    const page = await context.newPage();
    if (timeout) page.setDefaultTimeout(timeout);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    if (checkConsole) page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await run(page, context);
    if (checkBuildError) assert.equal(await txt(page, 'Build Error').count(), 0);
    if (checkAppError) assert.equal(await txt(page, 'Application error:', false).count(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); await browser.close(); }
}
