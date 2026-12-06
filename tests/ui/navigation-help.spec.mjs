import assert from 'node:assert/strict';
import test from 'node:test';
import { BASE, deferred, assertNoOverflow, withPage, btn, lnk, heading, lbl, txt } from '../helpers/ui.mjs';

async function assertDocsBeforeLanguage(page) {
  const docs = lnk(page, '帮助文档'), lang = btn(page, '切换为 English');
  await docs.waitFor();
  assert.equal(await docs.evaluate(el => el.nextElementSibling?.getAttribute('aria-label')), '切换为 English');
  const [d, l] = await Promise.all([docs.boundingBox(), lang.boundingBox()]);
  assert.ok(d.x + d.width <= l.x + 1 && Math.abs(d.y + d.height / 2 - l.y - l.height / 2) <= 2);
  return docs;
}

test('导航权限隔离、原地过渡保草稿、慢导航进度反馈与管理后台右侧切换', { timeout: 180000 }, async () => {
  await withPage({ role: 'member' }, async (page, context) => {
    await page.goto(BASE); await heading(page, '你想完成什么？').waitFor();
    assert.equal(await lnk(page, '管理后台').count(), 0);
    for (const r of ['/settings?section=admin', '/settings?section=admin&adminSection=skills', '/settings?section=admin&adminSection=media', '/settings?section=admin&adminSection=image']) {
      await page.goto(`${BASE}${r}`);
      await page.waitForURL(`${BASE}/`);
    }
    const statusChecks = [
      ['/api/admin/models', 403], ['/api/admin/skills', 403], ['/api/admin/media', 403],
      ['/media', 200], ['/media/image', 200], ['/media/audio', 200],
      ['/api/media/capabilities', 200], ['/api/media/audio/elevenlabs/voices', 200],
      ['/api/memories', 404], ['/api/skills', 404],
    ];
    for (const [r, s] of statusChecks) {
      assert.equal((await context.request.get(`${BASE}${r}`)).status(), s, r);
    }
    await page.goto(`${BASE}/settings`); assert.equal(await page.getByRole('navigation', { name: '设置分类' }).getByRole('button', { name: /记忆|技能/ }).count(), 0);
  });

  await withPage({ role: 'admin', reducedMotion: 'reduce' }, async (page, context) => {
    await page.goto(`${BASE}/settings?section=admin&adminSection=image`);
    await btn(page.getByRole('navigation', { name: '媒体工作区' }), '语音合成').click(); await page.waitForURL(`${BASE}/settings?section=admin&adminSection=audio`);
    await page.getByRole('tab', { name: '声音复刻' }).click(); await page.getByRole('tabpanel', { name: '声音复刻' }).waitFor();
    await lnk(page, '返回对话', false).click(); await page.waitForURL(`${BASE}/`);
    await btn(page, '资料与成果').click(); await page.getByRole('complementary', { name: '对话资料与成果' }).waitFor();
    await page.getByRole('tab', { name: '成果与引用', exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 }); await page.keyboard.press('Escape');
    await page.getByRole('complementary', { name: '对话资料与成果' }).waitFor({ state: 'hidden' });
    await page.goto(`${BASE}/settings?section=general`);
    await btn(page.getByRole('navigation', { name: '设置分类' }), /助手/, false).click(); await heading(page, '助手').waitFor(); await assertNoOverflow(page);
    await btn(page, '全部设置').click(); await btn(page.getByRole('navigation', { name: '设置分类' }), /^管理后台/, false).click();
    await page.waitForURL(`${BASE}/settings?section=admin&adminSection=models`); await heading(page, 'DeepSeek 对话服务').waitFor(); await assertNoOverflow(page);

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${BASE}/settings?section=general&returnTo=%2Fmedia%2Faudio`, { waitUntil: 'networkidle' });
    const nav = page.getByRole('navigation', { name: '设置分类', exact: true });
    await nav.evaluate(el => { el.dataset.instance = 'settings-list'; });
    const reqs = []; page.on('request', r => { if (r.isNavigationRequest() || (new URL(r.url()).pathname === '/settings' && r.headers().rsc === '1')) reqs.push(r.url()); });
    await btn(nav, '管理后台').click(); await heading(page, 'DeepSeek 对话服务').waitFor();
    const adminNav = page.getByRole('navigation', { name: '后台管理', exact: true });
    for (const name of ['全局技能', '云端沙盒', '图片与语音']) { await btn(adminNav, name).click(); await heading(page, name).waitFor(); assert.equal(await nav.getAttribute('data-instance'), 'settings-list'); }
    await btn(page.getByRole('navigation', { name: '媒体工作区', exact: true }), '语音合成').click(); await page.getByRole('tab', { name: '声音复刻' }).waitFor();
    await btn(nav, '助手').click(); assert.equal(new URL(page.url()).searchParams.has('adminSection'), false);
    await btn(nav, '管理后台').click(); await page.getByRole('tab', { name: '声音复刻' }).waitFor();
    const u = new URL(page.url());
    assert.deepEqual(
      [u.pathname, u.searchParams.get('adminSection'), u.searchParams.get('returnTo'), reqs, context.pages().length],
      ['/settings', 'audio', '/media/audio', [], 1],
    );
    await page.reload(); assert.equal(await lnk(page, '返回媒体创作').getAttribute('href'), '/media/audio');
  });

  for (const [width, reducedMotion] of [[1360, 'no-preference'], [390, 'reduce']]) {
    await withPage({ role: 'admin', viewport: { width, height: 900 }, reducedMotion }, async page => {
      const held = deferred(), navs = [];
      try {
        await page.goto(BASE);
        const openSettings = async () => {
          if (width < 768) await btn(page, '打开对话列表').click();
          await btn(page, '设置').click();
          await page.waitForURL(`${BASE}/settings?section=general`);
        };
        const openGeneral = async () => {
          if (width < 768) await btn(page.getByRole('navigation', { name: '设置分类' }), /^通用/, false).click();
          await lbl(page, '昵称').waitFor();
        };
        const composer = page.getByRole('textbox', { name: '消息', exact: true });
        await composer.fill('进入设置前写下的草稿'); await page.waitForFunction(() => !document.querySelector('button[aria-label="发送"]').disabled);
        await composer.evaluate(el => { el.dataset.instance = 'original-composer'; });
        await page.route('**/api/settings', async r => { await held.promise; await r.continue(); });
        page.on('request', r => { const u = new URL(r.url()); if (r.isNavigationRequest() || (u.pathname === '/settings' && u.searchParams.get('section') === 'general' && r.headers().rsc === '1')) navs.push(r.url()); });
        await openSettings(); await openGeneral();
        assert.deepEqual([await txt(page, '正在加载设置…').count(), await page.getByRole('status', { name: '正在切换页面', exact: true }).count(), navs, await composer.count()], [0, 0, [], 0]);
        held.resolve(); await page.goBack(); await composer.waitFor();
        assert.deepEqual([await composer.inputValue(), await composer.getAttribute('data-instance')], ['进入设置前写下的草稿', 'original-composer']);
        await page.goForward(); await openGeneral(); if (width < 768) await btn(page, '全部设置').click();
        await lnk(page, '返回对话').click(); await composer.waitFor();
        assert.deepEqual([await composer.inputValue(), await composer.getAttribute('data-instance')], ['进入设置前写下的草稿', 'original-composer']);
        await openSettings(); await page.reload(); await openGeneral(); await assertNoOverflow(page);
      } finally { held.resolve(); }
    });
  }

  await withPage({ role: 'admin' }, async page => {
    const held = deferred();
    try {
      await page.route('**/*', async r => { if (new URL(r.request().url()).pathname === '/media' && r.request().headers().rsc === '1') await held.promise; await r.continue(); });
      await page.goto(BASE); await lnk(page, '媒体创作').click(); await page.getByRole('status', { name: '正在切换页面' }).waitFor();
      const frames = await page.evaluate(() => new Promise(resolve => { let n = 0, end = performance.now() + 250; const tick = () => { n++; if (performance.now() >= end) resolve(n); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); }));
      assert.ok(frames > 3); held.resolve(); await page.waitForURL(`${BASE}/media`);
      await page.getByRole('status', { name: '正在切换页面' }).waitFor({ state: 'hidden' });
    } finally { held.resolve(); }
  });
});

test('帮助文档鉴权、管理指南 HTML/RSC 隔离、中英文搜索定位与 320px 手机适配', { timeout: 180000 }, async () => {
  const helpPage = (opts, run) => withPage({ reducedMotion: 'reduce', headers: { 'accept-language': 'zh-CN' }, timeout: 20000, navTimeout: 45000, ...opts }, run);
  await helpPage({ role: null }, async page => {
    await page.goto(`${BASE}/help`, { waitUntil: 'networkidle' }); assert.equal(new URL(page.url()).pathname, '/');
    await heading(page, '登录 Vectaix AI').waitFor();
  });
  await helpPage({ role: 'admin' }, async (page, context) => {
    const html = await (await context.request.get(`${BASE}/help`)).text();
    assert.ok(html.includes('连接 DeepSeek') && html.includes('发起一个任务'));
    await page.goto(`${BASE}/help?section=admin-models`, { waitUntil: 'networkidle' });
    await heading(page, 'DeepSeek 对话服务', { level: 2 }).waitFor();
    const topics = page.getByRole('navigation', { name: '帮助目录', exact: true });
    await lnk(topics, '全局技能').click(); await heading(page, '从 GitHub 安装技能').waitFor();
    await lnk(topics, '开始使用').click(); await heading(page, '发起一个任务').waitFor();
  });
  await helpPage({ role: 'member' }, async (page, context) => {
    const restricted = ['admin-models', '连接 DeepSeek', '从 GitHub 安装技能', '启用并测试云端执行', '开通图片和语音服务', '删除普通用户账号'];
    for (const rsc of [false, true]) {
      const res = await context.request.get(`${BASE}/help${rsc ? '?_rsc=help-role-check' : ''}`, { headers: rsc ? { RSC: '1' } : {} });
      const body = await res.text();
      assert.ok(res.status() === 200 && body.includes('发起一个任务') && (!rsc || /text\/x-component/.test(res.headers()['content-type'])));
      for (const s of restricted) assert.equal(body.includes(s), false, s);
    }
    const forb = await context.request.get(`${BASE}/help?section=admin-models`);
    assert.deepEqual([forb.status(), (await forb.text()).includes('连接 DeepSeek')], [404, false]);
    await page.goto(BASE, { waitUntil: 'networkidle' });
    const composer = page.getByRole('textbox', { name: '消息', exact: true }); await composer.fill('先查帮助，再继续完成这段草稿。');
    await (await assertDocsBeforeLanguage(page)).click(); await heading(page, '帮助文档', { level: 1 }).waitFor();
    await lnk(page, '返回对话').click(); await composer.waitFor(); assert.equal(await composer.inputValue(), '先查帮助，再继续完成这段草稿。');
    await page.goto(`${BASE}/media/image`, { waitUntil: 'networkidle' });
    await (await assertDocsBeforeLanguage(page)).click();
    await heading(page, '帮助文档', { level: 1 }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get('returnTo'), '/media/image');
    const back = lnk(page, '返回媒体创作');
    assert.equal(await back.getAttribute('href'), '/media/image');
    await back.click();
    await heading(page, '图片生成').waitFor();
    assert.equal(new URL(page.url()).pathname, '/media/image');

    await page.goto(`${BASE}/help`, { waitUntil: 'networkidle' }); await btn(page, '切换为 English').click();
    await heading(page, 'Help docs').waitFor(); await heading(page, 'Start a task').waitFor();
    const search = page.getByRole('searchbox', { name: 'Search help docs', exact: true }); await search.fill('voice');
    await heading(page, 'Search results').waitFor();
    const resLink = page.getByRole('link').filter({ has: heading(page, 'Clone a voice') });
    const dest = new URL(await resLink.getAttribute('href'), BASE); await resLink.click();
    const article = page.getByRole('article').filter({ has: heading(page, 'Clone a voice') }); await article.waitFor();
    assert.equal(new URL(page.url()).hash, dest.hash);
    await page.waitForFunction(() => document.activeElement?.id === location.hash.slice(1));
    const reading = page.getByRole('main');
    const [hb, rb] = await Promise.all([heading(article, 'Clone a voice').boundingBox(), reading.boundingBox()]);
    assert.ok(hb.y >= rb.y && hb.y + hb.height <= rb.y + rb.height && await reading.evaluate(el => el.scrollTop > 0) && await search.inputValue() === '');
    await search.fill('zzzz-no-matching-help-topic'); await page.getByRole('status').filter({ hasText: 'No articles match. Try a feature name' }).waitFor();
    assert.equal(await reading.getByRole('link').count(), 0);
    await btn(page, 'Clear search').click(); await btn(page, 'Switch to 中文').click();
    await page.getByRole('searchbox', { name: '搜索帮助文档', exact: true }).fill('复刻');
    await page.getByRole('link').filter({ has: heading(page, '复刻一个音色') }).waitFor();
  });
  await helpPage({ role: 'member', viewport: { width: 320, height: 740 } }, async page => {
    await page.goto(`${BASE}/help`, { waitUntil: 'networkidle' }); await heading(page, '开始使用', { level: 2 }).waitFor(); await assertNoOverflow(page);
    const contents = btn(page, /^目录/, false); assert.equal(await contents.getAttribute('aria-expanded'), 'false');
    await contents.click(); const dir = page.getByRole('navigation', { name: '帮助目录', exact: true });
    await lnk(dir, '文件与资料').click(); await heading(page, '文件与资料', { level: 2 }).waitFor();
    assert.deepEqual([await contents.getAttribute('aria-expanded'), await dir.isVisible()], ['false', false]); await assertNoOverflow(page);
    await page.goBack(); await heading(page, '开始使用', { level: 2 }).waitFor();
    await page.goForward(); await heading(page, '文件与资料', { level: 2 }).waitFor();
    await btn(page, '切换为 English').click(); await heading(page, 'Files and resources', { level: 2 }).waitFor(); await assertNoOverflow(page);
    await btn(page, 'Switch to 中文').click(); await lnk(page, '返回对话').click(); await assertDocsBeforeLanguage(page); await assertNoOverflow(page);
    await page.goto(`${BASE}/media/audio`, { waitUntil: 'networkidle' }); await assertDocsBeforeLanguage(page); await assertNoOverflow(page);
  });
});
