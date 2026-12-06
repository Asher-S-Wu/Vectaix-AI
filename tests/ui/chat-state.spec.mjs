import test from 'node:test';
import assert from 'node:assert/strict';
import { BASE, PNG, deferred, withPage, btn, lnk, heading, lbl, txt } from '../helpers/ui.mjs';

const firstId = '000000000000000000000001', secondId = '000000000000000000000002';
const imageFile = { name: '参考图片.png', mimeType: 'image/png', buffer: PNG };
const documentFile = { name: '需求说明.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\nUI attachment fixture') };
const conversations = [
  { _id: firstId, title: '第一段对话', model: 'historical-chat-model', messages: [{ id: 'first-message', role: 'user', content: '第一段内容' }] },
  { _id: secondId, title: '第二段对话', model: 'historical-chat-model', messages: [{ id: 'second-message', role: 'user', content: '第二段内容' }] },
];

const msgInput = p => p.getByRole('textbox', { name: '消息', exact: true });
const pendingList = p => p.getByRole('list', { name: '待发送附件', exact: true });
const fileInput = p => lbl(p, '选择图片或附件');
const openConv = (p, name) => btn(p, name).click({ position: { x: 20, y: 20 } });

async function readChatUpload(route, fileId) {
  const req = route.request(); assert.equal(req.method(), 'POST');
  const form = await new Request(req.url(), { method: 'POST', headers: req.headers(), body: req.postDataBuffer() }).formData();
  assert.deepEqual([form.get('kind'), form.has('model')], ['chat', false]);
  const file = form.get('file'); assert.ok(file instanceof File);
  return { fileId, url: `/api/files/${fileId}`, name: file.name, mimeType: file.type, size: file.size, extension: file.name.split('.').at(-1), category: file.type.startsWith('image/') ? 'image' : 'document' };
}
const completeTask = r => r.fulfill({ json: { conversation: { ...conversations[0], messages: [{ id: 'am', role: 'user', content: r.request().postDataJSON().prompt }] }, task: { _id: 'at', conversationId: firstId, status: 'completed' } } });
const transferFile = (page, action, file, size) => page.evaluate(({ action, name, type, bytes, size }) => {
  const dt = new DataTransfer(); dt.items.add(new File([size ? new Uint8Array(size) : new Uint8Array(bytes)], name, { type }));
  if (action === 'paste') { const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }); document.querySelector('.composer-shell textarea').dispatchEvent(e); return e.defaultPrevented; }
  const s = document.querySelector('.composer-shell'), o = new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }), d = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true });
  s.dispatchEvent(o); s.dispatchEvent(d); return o.defaultPrevented && d.defaultPrevented;
}, { action, name: file.name, type: file.mimeType, bytes: Array.from(file.buffer), size });

const withChat = (run, beforeLoad) => withPage({ role: 'member' }, async page => {
  await page.route('**/api/conversations', r => r.fulfill({ json: { conversations } }));
  await page.route('**/api/conversations/*', r => r.fulfill({ json: { conversation: conversations.find(c => r.request().url().endsWith(c._id)) } }));
  await page.route('**/api/tasks?*', r => r.fulfill({ json: { tasks: [] } }));
  if (beforeLoad) await beforeLoad(page);
  await page.goto(BASE); await msgInput(page).waitFor();
  await page.waitForFunction(() => document.querySelector('[aria-label="退出登录"]') || [...document.querySelectorAll('[role="alert"]')].some(el => el.textContent.startsWith('设置加载失败')));
  await run(page);
});

test('设置重试、对话竞态切换、首次恢复、编辑保附件与中文输入法回车', { timeout: 150000 }, async () => {
  let attempts = 0;
  await withChat(async page => {
    const retry = btn(page, '重新加载设置'); await retry.waitFor();
    await msgInput(page).fill('加载完成后继续发送'); assert.equal(await btn(page, '发送').isDisabled(), true);
    await retry.click(); await retry.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => !document.querySelector('button[aria-label="发送"]').disabled);
    assert.deepEqual([await msgInput(page).inputValue(), await page.evaluate(() => JSON.parse(localStorage.getItem('vrelay_ui_webSearch')).enabled)], ['加载完成后继续发送', false]);
    await page.route('**/api/tasks', r => { assert.deepEqual([r.request().postDataJSON().prompt, r.request().postDataJSON().webSearch.enabled], ['加载完成后继续发送', false]); return completeTask(r); });
    await msgInput(page).press('Enter'); await page.waitForFunction(() => document.querySelector('.composer-shell textarea').value === '');
  }, async page => {
    await page.addInitScript(() => localStorage.setItem('vrelay_ui_webSearch', JSON.stringify({ enabled: false })));
    await page.route('**/api/settings', r => ++attempts === 1 ? r.fulfill({ status: 503, json: { error: '加载设置失败' } }) : r.continue());
  });

  await withChat(async page => {
    const h = deferred();
    await page.route(`**/api/conversations/${firstId}`, async r => { await h.promise; await r.fulfill({ json: { conversation: conversations[0] } }); });
    const req = page.waitForRequest(`**/api/conversations/${firstId}`);
    await openConv(page, '第一段对话'); await req; await openConv(page, '第二段对话'); await txt(page, '第二段内容').waitFor();
    h.resolve(); await page.unroute(`**/api/conversations/${firstId}`);
    await page.waitForFunction(() => document.querySelector('button[aria-current="page"]')?.textContent.includes('第二段对话'));
    assert.equal(await txt(page, '第一段内容').count(), 0);
    await openConv(page, '第一段对话'); await txt(page, '第一段内容').waitFor();
    await btn(page, '编辑消息').click(); await btn(page, '重新发送').waitFor();
    await openConv(page, '第二段对话'); await txt(page, '第二段内容').waitFor();
    assert.deepEqual([await btn(page, '重新发送').count(), await page.locator('textarea').count()], [0, 1]);
  });

  const held = deferred(), requested = deferred(); let submitted = 0;
  await withChat(async page => {
    await requested.promise;
    await page.route('**/api/tasks', async r => { submitted++; const b = r.request().postDataJSON(); assert.deepEqual([b.conversationId, Object.hasOwn(b, 'model')], [firstId, false]); await r.fulfill({ status: 400, json: { error: '发送已到达恢复的对话' } }); });
    const inp = page.getByPlaceholder('输入问题或描述任务，也可以添加文件…');
    await inp.fill('恢复完成后发送'); await inp.press('Enter'); assert.equal(submitted, 0);
    held.resolve(); await txt(page, '第一段内容').waitFor(); await inp.press('Enter');
    await txt(page, '发送已到达恢复的对话').waitFor(); assert.equal(submitted, 1);
  }, async page => {
    await page.addInitScript(id => { localStorage.setItem('vrelay-current-conversation', id); localStorage.setItem('vrelay_ui_model', 'historical-chat-model'); }, firstId);
    await page.route(`**/api/conversations/${firstId}`, async r => { requested.resolve(); await held.promise; await r.fulfill({ json: { conversation: conversations[0] } }); });
  });

  await withChat(async page => {
    const fileId = 'edited-image', h = deferred(); let deleted = 0;
    const conv = { ...conversations[0], messages: [{ ...conversations[0].messages[0], parts: [{ text: '第一段内容' }, { inlineData: { fileId, url: `/api/files/${fileId}`, mimeType: 'image/png' } }] }] };
    await page.route(`**/api/conversations/${firstId}`, r => r.fulfill({ json: { conversation: conv } }));
    await page.route(`**/api/files/${fileId}`, r => { if (r.request().method() === 'DELETE') deleted++; return r.fulfill({ contentType: 'image/png', body: PNG }); });
    await page.route('**/api/tasks', async r => { assert.deepEqual(r.request().postDataJSON().attachments, [{ fileId }]); await h.promise; await r.fulfill({ json: { conversation: conversations[0], task: { _id: 'et', conversationId: firstId, status: 'completed' } } }); });
    await openConv(page, '第一段对话'); await txt(page, '第一段内容').waitFor(); await btn(page, '编辑消息').click();
    await page.getByRole('img', { name: '参考图片 1', exact: true }).waitFor();
    assert.equal(await page.locator('.composer-shell input[type="file"]').count(), 1);
    const sent = page.waitForRequest(r => r.url().endsWith('/api/tasks') && r.method() === 'POST');
    await btn(page, '重新发送').click(); await sent;
    await openConv(page, '第二段对话'); await txt(page, '第二段内容').waitFor();
    assert.equal(deleted, 0); h.resolve();
  });

  await withChat(async page => {
    const h = deferred(); let sentCount = 0;
    await page.route('**/api/tasks', async r => { sentCount++; const b = r.request().postDataJSON(); assert.equal(Object.hasOwn(b, 'model'), false); await h.promise; await r.fulfill({ json: { conversation: { _id: firstId, messages: [{ id: 'sm', role: 'user', content: b.prompt }] }, task: { _id: 'tt', conversationId: firstId, status: 'completed' } } }); });
    const inp = page.getByPlaceholder('输入问题或描述任务，也可以添加文件…');
    assert.deepEqual([
      await page.locator('.composer-shell textarea').count(),
      await page.locator('.composer-shell button').count(),
      await btn(page, '语音输入').count(),
      await page.locator('.composer-shell input').count(),
      await btn(page.locator('.composer-shell'), '上传图片或附件').count(),
      await fileInput(page).getAttribute('type'),
      await fileInput(page).evaluate(el => el.multiple),
      await fileInput(page).isVisible(),
    ], [1, 3, 1, 1, 1, 'file', true, false]);
    await inp.fill('正在输入中文');
    assert.equal(await inp.evaluate(el => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }))), true);
    assert.deepEqual([sentCount, await inp.inputValue()], [0, '正在输入中文']);
    const req = page.waitForRequest(r => r.url().endsWith('/api/tasks') && r.method() === 'POST');
    await inp.press('Enter'); await req; await btn(page, '新任务').first().click(); h.resolve();
    await page.waitForFunction(() => document.querySelector('textarea')?.value === '');
    await heading(page, '你想完成什么？').waitFor();
    assert.deepEqual([await page.locator('button[aria-current="page"]').count(), await txt(page, '正在输入中文').count(), sentCount], [0, 0, 1]);
  });
});

test('附件上传预览删除、失败重试、切换账号取消、粘贴拖放与数量大小限制', { timeout: 150000 }, async () => {
  await withChat(async page => {
    const uploads = [], requests = [], del = deferred();
    await page.route('**/api/upload', async r => { const a = await readChatUpload(r, `selected-${uploads.length + 1}`); uploads.push(a); await r.fulfill({ status: 201, json: a }); });
    await page.route('**/api/files/*', async r => r.request().method() === 'DELETE' ? (assert.equal(r.request().url(), `${BASE}/api/files/selected-1`), await del.promise, r.fulfill({ json: { success: true } })) : r.fulfill({ contentType: 'image/png', body: PNG }));
    await page.route('**/api/tasks', async r => { requests.push(r.request().postDataJSON()); await completeTask(r); });
    const ch = page.waitForEvent('filechooser');
    await btn(page, '上传图片或附件').click();
    await (await ch).setFiles([imageFile, documentFile]);
    const list = pendingList(page);
    await txt(list, documentFile.name).waitFor();
    await txt(list, imageFile.name).waitFor();
    await page.waitForFunction(n => {
      const i = [...document.querySelectorAll('.composer-shell img')].find(el => el.alt === n);
      return i?.complete && i.naturalWidth > 0;
    }, imageFile.name);
    assert.deepEqual([
      await list.getByRole('img', { name: imageFile.name, exact: true }).count(),
      await lnk(list, `预览 ${documentFile.name}`).getAttribute('href'),
      uploads.map(f => f.name),
    ], [1, '/api/files/selected-2', [imageFile.name, documentFile.name]]);
    const delReq = page.waitForRequest(r => r.method() === 'DELETE' && r.url().endsWith('/api/files/selected-1'));
    await btn(list, `移除 ${imageFile.name}`).click(); await delReq;
    assert.equal(await btn(page, '发送').isDisabled(), true); await msgInput(page).press('Enter'); assert.equal(requests.length, 0);
    del.resolve(); await btn(list, `移除 ${imageFile.name}`).waitFor({ state: 'detached' });
    await btn(page, '发送').click(); await list.waitFor({ state: 'detached' });
    assert.deepEqual([requests.length, requests[0].prompt, requests[0].attachments, Object.hasOwn(requests[0], 'model')], [1, '请分析附件', [{ fileId: 'selected-2' }], false]);
  });

  await withChat(async page => {
    let upCount = 0; const reqs = [];
    await page.route('**/api/files/*', r => r.fulfill({ contentType: 'image/png', body: PNG }));
    await page.route('**/api/upload', async r => { const a = await readChatUpload(r, `retry-${++upCount}`); await r.fulfill(upCount === 2 ? { status: 503, json: { error: '文档上传暂时失败' } } : { status: 201, json: a }); });
    await page.route('**/api/tasks', async r => { reqs.push(r.request().postDataJSON()); await (reqs.length === 1 ? r.fulfill({ status: 503, json: { error: '消息发送暂时失败' } }) : completeTask(r)); });
    const list = pendingList(page); await msgInput(page).fill('请结合附件整理要点'); await fileInput(page).setInputFiles([imageFile, documentFile]);
    await page.getByRole('alert').filter({ hasText: '文档上传暂时失败' }).waitFor();
    assert.deepEqual([await msgInput(page).inputValue(), await list.getByRole('listitem').count(), await fileInput(page).inputValue()], ['请结合附件整理要点', 1, '']);
    await fileInput(page).setInputFiles(documentFile); await txt(list, documentFile.name).waitFor();
    await btn(page, '发送').click(); await txt(page, '消息发送暂时失败').waitFor();
    await btn(page, '发送').click(); await list.waitFor({ state: 'detached' });
    assert.deepEqual([await msgInput(page).inputValue(), upCount, reqs.length, reqs[1].attachments], ['', 3, 2, [{ fileId: 'retry-1' }, { fileId: 'retry-3' }]]);
  });

  await withChat(async page => {
    const up = deferred(); const reqs = [];
    await page.route('**/api/upload', async r => { const a = await readChatUpload(r, 'pending-doc'); await up.promise; await r.fulfill({ status: 201, json: a }); });
    await page.route('**/api/tasks', async r => { reqs.push(r.request().postDataJSON()); await completeTask(r); });
    await msgInput(page).fill('等待附件上传');
    const uReq = page.waitForRequest('**/api/upload'); await fileInput(page).setInputFiles(documentFile); await uReq;
    assert.equal(await btn(page, '发送').isDisabled(), true); await msgInput(page).press('Enter'); assert.equal(reqs.length, 0);
    up.resolve(); await txt(pendingList(page), documentFile.name).waitFor();
    await btn(page, '发送').click(); await pendingList(page).waitFor({ state: 'detached' });
    assert.deepEqual([reqs.length, reqs[0].attachments], [1, [{ fileId: 'pending-doc' }]]);
  });

  await withChat(async page => {
    const up = deferred(), done = deferred(), uploads = [], failed = [];
    page.on('requestfailed', r => { if (r.url().endsWith('/api/upload')) failed.push(r); });
    await page.route('**/api/files/*', r => r.fulfill({ contentType: 'image/png', body: PNG }));
    await page.route('**/api/upload', async r => { const a = await readChatUpload(r, `acc-${uploads.length + 1}`); uploads.push(a); if (uploads.length === 1) { await up.promise; try { await r.fulfill({ status: 201, json: a }); } finally { done.resolve(); } } else await r.fulfill({ status: 201, json: a }); });
    await msgInput(page).fill('原账号的附件草稿');
    const fp = page.waitForRequest('**/api/upload'); await fileInput(page).setInputFiles([imageFile, documentFile]); const fReq = await fp;
    await btn(page, '退出登录').click();
    await page.getByPlaceholder('邮箱', { exact: true }).fill('admin@example.test');
    await page.getByPlaceholder('密码', { exact: true }).fill('Vrelay-Test-2026!');
    const lp = page.waitForResponse(r => r.url().endsWith('/api/auth/login') && r.request().method() === 'POST');
    await btn(page, '登录').click(); assert.equal((await (await lp).json()).user.email, 'admin@example.test');
    await msgInput(page).waitFor();
    up.resolve();
    await done.promise;
    await page.waitForLoadState('networkidle');
    assert.deepEqual([
      uploads.map(f => f.name),
      failed,
      await msgInput(page).inputValue(),
      await pendingList(page).count(),
      await btn(page, '上传图片或附件').isEnabled(),
      await btn(page, '发送').isDisabled(),
    ], [[imageFile.name], [fReq], '', 0, true, true]);
    assert.match(fReq.failure().errorText, /ABORTED/);
  });

  await withChat(async page => {
    const uploads = [], reqs = [];
    await page.route('**/api/files/*', r => r.fulfill({ contentType: 'image/png', body: PNG }));
    await page.route('**/api/upload', async r => { const a = await readChatUpload(r, `t-${uploads.length + 1}`); uploads.push(a); await r.fulfill({ status: 201, json: a }); });
    await page.route('**/api/tasks', async r => { reqs.push(r.request().postDataJSON()); await completeTask(r); });
    const list = pendingList(page); await msgInput(page).fill('整理图片和文档');
    assert.equal(await transferFile(page, 'paste', imageFile), true); await list.getByRole('img', { name: imageFile.name, exact: true }).waitFor();
    assert.equal(await transferFile(page, 'drop', documentFile), true); await txt(list, documentFile.name).waitFor();
    await btn(page, '发送').click(); await list.waitFor({ state: 'detached' });
    assert.deepEqual([reqs.length, reqs[0].prompt, reqs[0].attachments], [1, '整理图片和文档', [{ fileId: 't-1' }, { fileId: 't-2' }]]);

    let limitUps = 0; await page.route('**/api/upload', async r => r.fulfill({ status: 201, json: await readChatUpload(r, `l-${++limitUps}`) }));
    const docs = Array.from({ length: 6 }, (_, i) => ({ name: `资料${i + 1}.txt`, mimeType: 'text/plain', buffer: Buffer.from('附件内容') }));
    await fileInput(page).setInputFiles(docs); await page.getByRole('alert').filter({ hasText: /最多.*5/ }).waitFor(); assert.equal(limitUps, 0);
    await transferFile(page, 'drop', documentFile, 20 * 1024 * 1024 + 1); await page.getByRole('alert').filter({ hasText: /20\s?MB/ }).waitFor(); assert.equal(limitUps, 0);
    await fileInput(page).setInputFiles(docs.slice(0, 5)); await txt(list, '资料5.txt').waitFor();
    assert.deepEqual([await list.getByRole('listitem').count(), limitUps, await btn(page, '上传图片或附件').isDisabled()], [5, 5, true]);
    await transferFile(page, 'paste', imageFile); await page.getByRole('alert').filter({ hasText: /最多.*5/ }).waitFor();
    assert.equal(limitUps, 5);
  });
});

test('登录退出失败、确认框焦点、切换保/清草稿、资料栏/审批/灯箱/编辑与滚动保持', { timeout: 180000 }, async () => {
  await withPage({ role: null }, async page => {
    await page.route('**/api/auth/login', r => r.abort('failed')); await page.goto(BASE);
    await page.getByPlaceholder('邮箱', { exact: true }).fill('member@example.test');
    await page.getByPlaceholder('密码', { exact: true }).fill('Vrelay-Test-2026!');
    await btn(page, '登录').click(); await txt(page, '网络连接失败，请检查网络后重试。').waitFor();
    assert.equal(await btn(page, '登录').isEnabled(), true);
  });

  await withChat(async page => {
    await page.route('**/api/auth/me', r => r.request().method() === 'DELETE' ? r.fulfill({ status: 503, json: { error: '退出服务暂时不可用' } }) : r.continue());
    await btn(page, '退出登录').click(); await txt(page, '退出失败：退出服务暂时不可用').waitFor();
    assert.deepEqual([await page.getByPlaceholder('邮箱', { exact: true }).count(), await btn(page, '退出登录').count()], [0, 1]);

    let deletes = 0;
    await page.route(`**/api/conversations/${firstId}`, r => r.request().method() === 'DELETE' ? (deletes++, r.fulfill({ json: { success: true } })) : r.fulfill({ json: { conversation: conversations[0] } }));
    const openDel = async () => {
      await btn(page, '“第一段对话”的操作').click();
      await page.getByRole('menuitem', { name: '删除', exact: true }).click();
    };
    const dlg = page.getByRole('alertdialog', { name: '删除对话', exact: true });
    await openDel();
    await dlg.waitFor();
    await btn(dlg, '取消').focus();
    await page.keyboard.press('Enter');
    await dlg.waitFor({ state: 'hidden' });
    await openDel();
    await dlg.waitFor();
    await btn(dlg, '删除').focus();
    await page.keyboard.press('Tab');
    assert.equal(await btn(dlg, '取消').evaluate(el => el === document.activeElement), true);
    await page.keyboard.press('Escape');
    await dlg.waitFor({ state: 'hidden' });
    assert.equal(deletes, 0);

    await openConv(page, '第一段对话'); await txt(page, '第一段内容').waitFor(); await msgInput(page).fill('第一段草稿');
    await page.route(`**/api/conversations/${secondId}`, r => r.fulfill({ status: 503, json: { error: '第二段读取失败' } }));
    await openConv(page, '第二段对话'); await txt(page, '加载对话失败：第二段读取失败').waitFor();
    assert.deepEqual([await txt(page, '第一段内容').count(), await msgInput(page).inputValue()], [1, '第一段草稿']);
    let sent; await page.route('**/api/tasks', async r => { sent = r.request().postDataJSON(); await completeTask(r); });
    await btn(page, '发送').click(); await page.waitForFunction(() => document.querySelector('.composer-shell textarea').value === '');
    assert.equal(sent.conversationId, firstId);
  });

  await withChat(async page => {
    await page.route('**/api/upload', async r => r.fulfill({ status: 201, json: await readChatUpload(r, 'iso-draft') }));
    await msgInput(page).fill('留在原任务的内容'); await fileInput(page).setInputFiles(documentFile); await pendingList(page).waitFor();
    await openConv(page, '第一段对话'); await txt(page, '第一段内容').waitFor();
    assert.deepEqual([await msgInput(page).inputValue(), await pendingList(page).count()], ['', 0]);
    await msgInput(page).fill('重新开始前的草稿'); await btn(page, '新任务').click(); assert.equal(await msgInput(page).inputValue(), '');

    const conv = { ...conversations[0], messages: [
      { id: 'q1', role: 'user', content: '第一问' }, { id: 'a1', role: 'model', content: '第一答', taskId: 't1', taskStatus: 'completed' },
      { id: 'q2', role: 'user', content: '第二问' }, { id: 'a2', role: 'model', content: '第二答', taskId: 't2', taskStatus: 'completed' },
    ] };
    let submits = 0, failFiles = true, retried = false;
    await page.route(`**/api/conversations/${firstId}`, r => r.fulfill({ json: { conversation: conv } }));
    await page.route('**/api/tasks', r => { submits++; return completeTask(r); });
    await page.route(`**/api/conversations/${firstId}/files`, r => failFiles ? r.fulfill({ status: 503, json: { error: '资料读取失败' } }) : (retried = true, r.fulfill({ json: { files: [] } })));
    await openConv(page, '第一段对话'); await txt(page, '第一答').waitFor();
    await btn(page, '重新生成').first().click();
    const dlg = page.getByRole('alertdialog', { name: '重新生成回复', exact: true }); await dlg.waitFor();
    assert.match(await dlg.textContent(), /后续.*对话.*成果/); await btn(dlg, '取消').click();
    assert.deepEqual([await txt(page, '第二答').count(), submits], [1, 0]);
    await btn(page, '资料与成果').click();
    const panel = page.getByRole('complementary', { name: '对话资料与成果', exact: true });
    await panel.getByRole('alert').waitFor(); failFiles = false;
    await btn(panel, '重新加载资料').click(); await btn(panel, '上传文件').waitFor();
    assert.deepEqual([await panel.getByRole('alert').count(), retried], [0, true]);
  });

  await withChat(async page => {
    const taskId = '0000000000000000000000a1', approval = { _id: 'review-one', status: 'pending', tool: '发送测试消息', arguments: { to: 'test@example.test', body: '确认正文' } };
    const conv = { ...conversations[0], messages: [{ id: 'aq', role: 'user', content: '发' }, { id: 'ar', role: 'model', content: '', taskId, taskStatus: 'waiting_approval' }] };
    let failing = true, decisions = 0;
    await page.route(`**/api/conversations/${firstId}`, r => r.fulfill({ json: { conversation: conv } }));
    await page.route('**/api/tasks?*', r => r.fulfill({ json: { tasks: [{ _id: taskId, conversationId: firstId, status: 'waiting_approval', output: '', mediaTasks: [] }] } }));
    await page.route(`**/api/tasks/${taskId}/approvals`, r => failing ? r.fulfill({ status: 503, json: { error: '确认请求读取失败' } }) : r.fulfill({ json: { approvals: [approval] } }));
    await page.route(`**/api/tasks/${taskId}/approvals/review-one`, async r => { decisions++; assert.equal(r.request().postDataJSON().decision, 'approved'); await r.fulfill({ json: { approval: { ...approval, status: 'approved' } } }); });
    await openConv(page, '第一段对话'); await txt(page, '确认请求读取失败').waitFor();
    failing = false; await btn(page, '重新加载确认请求').click(); await txt(page, '确认正文').waitFor();
    await btn(page, '允许这一次').click(); await btn(page, '允许这一次').waitFor({ state: 'hidden' }); assert.equal(decisions, 1);
  });

  await withChat(async page => {
    const fid = 'lightbox-download';
    const conv = { ...conversations[0], messages: [
      { id: 'pic', role: 'user', content: '图片', parts: [{ text: '图片' }, { inlineData: { fileId: fid, mimeType: 'image/png', url: `/api/files/${fid}` } }] },
      { id: 'old', role: 'model', content: '历史调研结果', taskId: 'ot', taskStatus: 'completed', artifacts: [{ fileId: 'old-report', url: '/api/files/old-report', name: '历史报告.pdf', mimeType: 'application/pdf' }], citations: [{ title: '历史引用来源', url: 'https://example.test/research' }] },
      { id: 'doc', role: 'user', content: '原始文档问题', parts: [{ text: '原始文档问题' }, { fileData: { fileId: 'ed-doc', url: '/api/files/ed-doc', name: '原始附件.pdf', mimeType: 'application/pdf', category: 'document', extension: 'pdf', size: 1024 } }] },
    ] };
    let body;
    await page.route(`**/api/conversations/${firstId}`, r => r.fulfill({ json: { conversation: conv } }));
    await page.route(`**/api/conversations/${firstId}/files`, r => r.fulfill({ json: { files: [] } }));
    await page.route(`**/api/files/${fid}`, r => r.request().resourceType() === 'fetch' ? r.fulfill({ status: 503, json: { error: '图片读取失败' } }) : r.fulfill({ contentType: 'image/png', body: PNG }));
    await page.route('**/api/tasks', async r => { body = r.request().postDataJSON(); await completeTask(r); });
    await openConv(page, '第一段对话'); await page.locator('.msg-bubble-user img').click();
    const dlg = page.getByRole('dialog', { name: '查看大图', exact: true }); await dlg.waitFor();
    await btn(dlg, '下载').click(); await dlg.getByRole('alert').waitFor();
    assert.ok(/503/.test(await dlg.getByRole('alert').textContent()) && await btn(dlg, '下载').isEnabled());
    await btn(dlg, '关闭').click(); await dlg.waitFor({ state: 'hidden' });
    await btn(page, '资料与成果').click();
    const panel = page.getByRole('complementary', { name: '对话资料与成果', exact: true });
    await panel.getByRole('tab', { name: '成果与引用', exact: true }).click();
    assert.deepEqual([await lnk(panel, '历史报告.pdf').getAttribute('href'), await lnk(panel, /历史引用来源/, false).getAttribute('href')], ['/api/files/old-report?download=1', 'https://example.test/research']);
    await btn(page, '编辑消息').nth(1).click(); await btn(page, '移除 原始附件.pdf').click();
    await page.getByRole('textbox', { name: '编辑消息', exact: true }).fill('去掉附件的新问题');
    await btn(page, '重新发送').click(); await page.getByRole('textbox', { name: '编辑消息', exact: true }).waitFor({ state: 'hidden' });
    assert.deepEqual([body.attachments, body.replaceFromMessageId, body.prompt], [[], 'doc', '去掉附件的新问题']);
  });

  await withChat(async page => {
    await btn(page, '退出登录').click();
    await page.getByPlaceholder('邮箱', { exact: true }).fill('member@example.test');
    await page.getByPlaceholder('密码', { exact: true }).fill('Vrelay-Test-2026!');
    await btn(page, '登录').click();
    const tid = '0000000000000000000000b1'; let updates = 0;
    const longReply = Array.from({ length: 60 }, (_, i) => `这是一段用于滚动的任务内容 ${i + 1}。`).join('\n\n');
    await page.route(`**/api/conversations/${firstId}`, r => r.fulfill({ json: { conversation: { ...conversations[0], messages: [{ id: 'sq', role: 'user', content: '长' }, { id: 'sr', role: 'model', content: longReply, taskId: tid, taskStatus: 'running' }] } } }));
    await page.route('**/api/tasks?*', r => r.fulfill({ json: { tasks: [{ _id: tid, conversationId: firstId, status: 'running', output: `${longReply}\n\n刷新 ${++updates}`, mediaTasks: [] }] } }));
    await openConv(page, '第一段对话');
    const list = page.locator('.mobile-scroll');
    await page.waitForFunction(() => { const el = document.querySelector('.mobile-scroll'); return el.scrollHeight > el.clientHeight * 2 && el.scrollTop > 100; });
    await list.hover(); await page.mouse.wheel(0, -900); await btn(page, '滚动到底部').waitFor();
    await page.waitForFunction(() => { const t = document.querySelector('.mobile-scroll').scrollTop, p = window.__chatScrollTest; window.__chatScrollTest = { top: t, frames: p?.top === t ? p.frames + 1 : 0 }; return window.__chatScrollTest.frames >= 5; });
    const top = await list.evaluate(el => el.scrollTop), before = updates;
    await page.waitForFunction(() => document.querySelector('.msg-bubble-ai')?.textContent.includes('刷新'));
    await page.waitForResponse(r => r.url().includes('/api/tasks?'));
    assert.ok(updates > before && Math.abs((await list.evaluate(el => el.scrollTop)) - top) < 80);
    await btn(page, '设置').click(); await lbl(page, '昵称').waitFor();
    await page.waitForResponse(r => r.url().includes('/api/tasks?'));
    await lnk(page, '返回对话').click(); await list.waitFor();
    await page.waitForFunction(() => !document.documentElement.dataset.navigationKind);
    assert.ok(Math.abs((await list.evaluate(el => el.scrollTop)) - top) < 80);
    await btn(page, '滚动到底部').click();
    await page.waitForFunction(() => { const el = document.querySelector('.mobile-scroll'); return el.scrollHeight - el.scrollTop - el.clientHeight < 80; });
  });
});
