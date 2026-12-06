import crypto from "node:crypto";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import BrowserSession from "@/models/BrowserSession";
import { encryptSecret, decryptSecret } from "../security/secrets.mjs";
import { assertPublicUrl, publicFetch } from "../security/publicUrl.mjs";
import { createStoredFile, createStoredFileFromWebStream, findOwnedStoredFile, getStoredFileAbsolutePath, deleteStoredFileDocument } from "../storage/service.js";
import { registerIntegrationFile } from "../integrations/artifacts.js";
import { startPublicProxy } from "./proxy.js";

const rt = (globalThis.__vectaixBrowser ||= { browser: null, proxy: null, active: null, queue: [], opening: null });
const pageId = (s, page) => [...s.pages].find(([, p]) => p === page)?.[0];
const describeTarget = async (el) => ({
  text: (await el.innerText()).slice(0, 500), label: await el.getAttribute("aria-label"),
  href: await el.getAttribute("href"), type: await el.getAttribute("type"), name: await el.getAttribute("name"),
});

async function engine() {
  if (rt.browser?.isConnected()) return rt.browser;
  return (rt.opening ||= (async () => {
    const { chromium } = await import("playwright-chromium");
    rt.proxy = await startPublicProxy();
    try {
      return (rt.browser = await chromium.launch({
        headless: true, proxy: { server: rt.proxy.url, bypass: "<-loopback>" },
        args: ["--disable-dev-shm-usage", "--disable-quic", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"],
      }));
    } catch (e) { await rt.proxy.close(); throw e; }
  })().finally(() => { rt.opening = null; }));
}

async function openSession(userId, taskId) {
  const [browser, saved] = await Promise.all([engine(), BrowserSession.findOne({ userId }).select("+storageState").lean()]);
  const storageState = saved?.storageState ? decryptSecret(saved.storageState, `browser:${userId}`) : undefined;
  const context = await browser.newContext({ viewport: { width: 1080, height: 760 }, acceptDownloads: false, serviceWorkers: "block", ...(storageState ? { storageState } : {}) });
  const s = { userId: String(userId), taskId: taskId ? String(taskId) : null, context, pages: new Map(), elements: new Map(), lastUsed: Date.now(), manual: !taskId, justOpened: true };
  try {
    await context.route("**/*", async (r) => { try { await assertPublicUrl(r.request().url()); await r.continue(); } catch { await r.abort(); } });
    context.on("page", (p) => {
      if (s.pages.size >= 3) return void p.close();
      const id = crypto.randomUUID();
      s.pages.set(id, p);
      p.setDefaultTimeout(10_000);
      p.on("close", () => { s.pages.delete(id); s.elements.delete(id); });
    });
    await context.newPage();
    return (rt.active = s);
  } catch (e) { await context.close(); throw e; }
}

export async function acquireBrowser(userId, taskId, signal) {
  userId = String(userId);
  taskId = taskId ? String(taskId) : null;
  if (rt.active?.userId === userId && rt.active.opening) await rt.sessionOpening;
  signal?.throwIfAborted();
  const s = rt.active;
  if (s?.userId === userId && !s.closing && (s.taskId === taskId || !taskId || (!rt.queue.length && !s.taskId && !s.manual))) {
    s.lastUsed = Date.now();
    if (taskId && !s.taskId) s.taskId = taskId;
    return s;
  }
  const ticket = { id: crypto.randomUUID(), userId, taskId }, started = Date.now();
  rt.queue.push(ticket);
  try {
    while (rt.queue[0] !== ticket || rt.active) {
      if (signal?.aborted || ticket.cancelled) throw new Error("任务已停止");
      const a = rt.active;
      if (rt.queue[0] === ticket && a?.userId === userId && !a.opening && !a.closing && !a.taskId && !a.manual) { a.taskId = taskId; return a; }
      if (Date.now() - started > 300_000) throw new Error("浏览器排队超时，请稍后重试");
      await delay(500, undefined, { signal });
    }
    if (ticket.cancelled || signal?.aborted) throw new Error("任务已停止");
    rt.active = { userId, taskId, opening: true, lastUsed: Date.now() };
    rt.sessionOpening = openSession(userId, taskId);
    try { return await rt.sessionOpening; } catch (e) { rt.active = null; throw e; } finally { rt.sessionOpening = null; }
  } finally { rt.queue = rt.queue.filter((x) => x !== ticket); }
}

export function browserStatus(userId) {
  const uid = String(userId), s = rt.active, mine = s?.userId === uid && !s.opening;
  return {
    active: Boolean(mine), busy: Boolean(s && s.userId !== uid), manual: Boolean(s?.userId === uid && s.manual),
    tabs: mine ? [...s.pages].map(([id, p]) => ({ id, url: p.url() })) : [], queued: rt.queue.filter((x) => x.userId === uid).length,
  };
}

export async function closeBrowser(userId, { revoke = false, taskId } = {}) {
  const uid = String(userId);
  if (!taskId) for (const t of rt.queue) if (t.userId === uid) t.cancelled = true;
  if (rt.active?.userId === uid && rt.active.opening && rt.sessionOpening) try { await rt.sessionOpening; } catch {}
  try {
    const s = rt.active;
    if (s?.userId === uid && !s.opening && (!taskId || s.taskId === String(taskId))) {
      await (s.closing ||= (async () => {
        try {
          if (!revoke) {
            const storageState = encryptSecret(await s.context.storageState(), `browser:${userId}`);
            await BrowserSession.findOneAndUpdate({ userId }, { $set: { storageState, savedAt: new Date() } }, { upsert: true });
          }
        } finally { try { await s.context.close(); } finally { if (rt.active === s) rt.active = null; } }
      })());
    }
    if (revoke) await BrowserSession.deleteOne({ userId });
  } finally {
    if (!rt.active && !rt.queue.length && rt.browser) {
      const { browser, proxy } = rt;
      rt.browser = rt.proxy = null;
      try { await browser.close(); } finally { await proxy?.close(); }
    }
  }
}

async function pageState(page) {
  const fields = [], forms = [];
  for (const el of (await page.locator("input,textarea,select").all()).slice(0, 200)) {
    const type = await el.getAttribute("type");
    fields.push({ name: await el.getAttribute("name"), label: await el.getAttribute("aria-label"), type, value: await el.inputValue(), checked: ["checkbox", "radio"].includes(type) ? await el.isChecked() : undefined });
  }
  for (const f of await page.locator("form").all()) forms.push({ action: await f.getAttribute("action"), method: await f.getAttribute("method") });
  return { url: page.url(), forms, text: (await page.locator("body").innerText()).slice(0, 50000), fields };
}

async function observe(s, page, id, manual) {
  const elements = [], descriptors = [];
  for (const el of (await page.locator('a,button,input,textarea,select,[role="button"],[role="link"]').all()).slice(0, 160)) {
    if (!await el.isVisible()) continue;
    descriptors.push({ element: elements.length, text: (await el.innerText()).slice(0, 150), label: await el.getAttribute("aria-label"), placeholder: await el.getAttribute("placeholder"), type: await el.getAttribute("type") });
    elements.push(el);
  }
  s.elements.set(id, elements);
  const screenshot = manual ? `data:image/jpeg;base64,${(await page.screenshot({ type: "jpeg", quality: 65 })).toString("base64")}` : undefined;
  return { tabId: id, url: page.url(), title: await page.title(), text: (await page.locator("body").innerText()).slice(0, 24000), elements: descriptors, ...(screenshot ? { screenshot } : {}) };
}

async function downloadLink({ s, page, target, userId, taskId, task, signal }) {
  const href = await target.getAttribute("href");
  if (!href) throw new Error("请选择文件的直接下载链接");
  const url = await assertPublicUrl(new URL(href, page.url()).href);
  const dlSig = signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000);
  const cookie = (await s.context.cookies(url.href)).map((c) => `${c.name}=${c.value}`).join("; ");
  const res = await publicFetch(url, { headers: { Cookie: cookie }, signal: dlSig });
  if (!res.ok || !res.body) { await res.body?.cancel(); throw new Error("文件下载失败"); }
  if (Number(res.headers.get("content-length")) > 20971520) { await res.body.cancel(); throw new Error("下载文件超过 20 MB 限制"); }
  const disp = res.headers.get("content-disposition") || "";
  const enc = /(?:^|;)\s*filename\*\s*=\s*UTF-8'[^']*'([^;]+)/i.exec(disp)?.[1];
  const plain = /(?:^|;)\s*filename\s*=\s*(?:"([^"]*)"|([^;]*))/i.exec(disp);
  const name = path.basename((enc ? decodeURIComponent(enc.trim()) : (plain?.[1] || plain?.[2]?.trim())) || await target.getAttribute("download") || decodeURIComponent(url.pathname.split("/").pop()) || "download");
  const file = await createStoredFileFromWebStream({
    userId, input: res.body, maxBytes: 20971520, signal: dlSig, originalName: name, mimeType: "application/octet-stream",
    extension: path.extname(name).slice(1).toLowerCase() || "bin", category: "document",
    kind: taskId ? "task-artifact" : "library", ownerType: taskId ? "task" : "library", ownerId: taskId,
  });
  try { return { file: await registerIntegrationFile({ userId, task, file }) }; } catch (e) { await deleteStoredFileDocument(file); throw e; }
}

export async function browserAction({ userId, taskId, task, action, signal, manual = false, frozen, uploadPath }) {
  const s = await acquireBrowser(userId, taskId, signal);
  if (s.opening) throw new Error("浏览器正在启动");
  const abort = () => { void closeBrowser(userId, { taskId }).catch(() => {}); };
  signal?.addEventListener("abort", abort, { once: true });
  try {
    signal?.throwIfAborted();
    if (!manual) {
      for (const since = Date.now(); s.manual; await delay(400, undefined, { signal })) {
        if (signal?.aborted || rt.active !== s) throw new Error("浏览器操作已停止");
        if (Date.now() - since > 300_000) throw Object.assign(new Error("等待用户交还浏览器已超时"), { stopTask: true });
      }
    }
    if (manual && !["observe", "screenshot", "resume"].includes(action.action)) s.manual = true;
    s.lastUsed = Date.now();
    if (action.action === "takeover" || action.action === "resume") { s.manual = action.action === "takeover"; return { manual: s.manual }; }
    let page = (frozen?.tabId || action.tabId) ? s.pages.get(frozen?.tabId || action.tabId) : s.pages.values().next().value;
    if (frozen) {
      const p = s.pages.get(frozen.tabId);
      const ok = p && JSON.stringify(await pageState(p)) === JSON.stringify(frozen.state)
        && (!frozen.target || (await frozen.target.isVisible() && JSON.stringify(await describeTarget(frozen.target)) === JSON.stringify(frozen.targetReview)));
      if (!ok) throw Object.assign(new Error("确认期间网页或目标内容发生变化，操作已停止，请重新确认"), { stopTask: true, code: "APPROVAL_TARGET_CHANGED" });
    }
    if (!page) throw new Error("页面不存在");
    if (action.action === "new_tab" && !s.justOpened) { if (s.pages.size >= 3) throw new Error("最多打开 3 个页面"); page = await s.context.newPage(); }
    s.justOpened = false;
    if (["navigate", "new_tab"].includes(action.action) && action.url) {
      await page.goto((await assertPublicUrl(action.url)).toString(), { waitUntil: "domcontentloaded", timeout: 30_000 });
    }
    const id = pageId(s, page);
    const loc = () => { const el = frozen?.target || (Number.isInteger(action.element) ? s.elements.get(id)?.[action.element] : null); if (!el) throw new Error("请先观察页面，再选择元素编号"); return el; };
    if (action.action === "click") await (manual && Number.isFinite(action.x) && Number.isFinite(action.y) ? page.mouse.click(action.x, action.y) : loc().click());
    else if (action.action === "fill") { const t = loc(); if (!manual && (await t.getAttribute("type")) === "password") throw new Error("请在浏览器面板中手动输入密码"); await t.fill(String(action.text || "")); }
    else if (action.action === "type") { if (!manual) throw new Error("仅用户可直接键入"); await page.keyboard.type(String(action.text || "")); }
    else if (action.action === "key") { if (!manual || !["Enter", "Tab", "Backspace", "Escape", "ArrowDown", "ArrowUp"].includes(action.key)) throw new Error("按键不允许"); await page.keyboard.press(action.key); }
    else if (action.action === "scroll") { const a = Number(action.amount); if (!Number.isFinite(a) || Math.abs(a) > 3000) throw new Error("滚动距离无效"); await page.mouse.wheel(0, a); }
    else if (action.action === "upload") {
      if (uploadPath) await loc().setInputFiles({ name: action.reviewFile.name, mimeType: action.reviewFile.mimeType, buffer: await readFile(uploadPath) });
      else { const f = await findOwnedStoredFile({ userId, fileId: action.fileId }); if (!f) throw new Error("上传文件不存在"); await loc().setInputFiles(getStoredFileAbsolutePath(f)); }
    } else if (action.action === "download") return await downloadLink({ s, page, target: loc(), userId, taskId, task, signal });
    else if (action.action === "close_tab") { await page.close(); if (!s.pages.size) await s.context.newPage(); return browserStatus(userId); }
    else if (!["navigate", "new_tab", "observe", "screenshot"].includes(action.action)) throw new Error("浏览器操作无效");
    if (action.action === "screenshot" && !manual) {
      const input = await page.screenshot({ type: "png" });
      const file = await createStoredFile({ userId, input, originalName: "浏览器截图.png", mimeType: "image/png", extension: "png", category: "image", kind: "task-artifact", ownerType: "task", ownerId: taskId });
      return { tabId: id, url: page.url(), file: await registerIntegrationFile({ userId, task, file, input }) };
    }
    return observe(s, page, id, manual);
  } finally { signal?.removeEventListener("abort", abort); }
}

export async function prepareBrowserAction({ userId, taskId, action, signal }) {
  const s = await acquireBrowser(userId, taskId, signal), page = action.tabId ? s.pages.get(action.tabId) : s.pages.values().next().value;
  if (!page) throw new Error("页面不存在");
  const tabId = pageId(s, page);
  let target, targetReview;
  if (["click", "fill", "upload", "download"].includes(action.action)) {
    const loc = s.elements.get(tabId)?.[action.element];
    if (!loc) throw new Error("请先观察页面，再选择元素编号");
    target = await loc.elementHandle();
    if (!target || !await target.isVisible()) throw new Error("目标元素已变化，请重新观察");
    targetReview = await describeTarget(target);
  }
  const state = await pageState(page);
  const fields = state.fields.filter((f) => f.type !== "hidden").map((f) => ({ ...f, value: f.type === "password" ? "（密码已填写）" : f.value }));
  return { tabId, target, targetReview, state, review: { url: state.url, title: await page.title(), target: targetReview, fields } };
}

(globalThis.__vectaixBrowserIdle ||= setInterval(() => {
  const s = rt.active;
  if (s && !s.opening && Date.now() - s.lastUsed > 600_000) void closeBrowser(s.userId).catch(() => {});
}, 60_000)).unref();
