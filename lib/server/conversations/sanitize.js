import { parseWebSearchConfig } from "@/lib/server/chat/requestConfig";
import { normalizeFileId } from "@/lib/shared/fileIds";
import { normalizeModelId } from "@/lib/shared/models";
import { normalizeWebBrowsingIdentifier } from "@/lib/shared/webBrowsing";

const UPDATE_KEYS = new Set(["title", "messages", "settings", "pinned", "model"]);
const TIMELINE_KINDS = new Set(["thought", "search", "reader", "tool", "approval", "planner", "writer", "image_gen"]);
const MODEL_RE = /^[\w./:@+-]{1,200}$/, TOOL_LIM = { d: 4, s: 8000, a: 12, k: 20 }, MEDIA_LIM = { d: 10, s: 250000, a: 200, k: 100 };
const isObj = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isId = (v) => typeof v === "string" && v.length > 0 && v.length <= 512;
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const reqStr = (v, max, msg) => { const s = typeof v === "string" ? v.trim() : ""; assert(s && s.length <= max, msg); return s; };
const isStoredUrl = (fid, url) => { const id = normalizeFileId(fid); return Boolean(id && url === `/api/files/${id}`); };
const parseDate = (v) => { if (!v) return null; const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d; };

function sanitizeTree(v, lim, d = 0) {
  if (d > lim.d) return undefined;
  if (typeof v === "string") return v.slice(0, lim.s);
  if (typeof v === "number" || typeof v === "boolean" || v == null) return v;
  if (Array.isArray(v)) return v.slice(0, lim.a).map((i) => sanitizeTree(i, lim, d + 1)).filter((i) => i !== undefined);
  if (!isObj(v)) return undefined;
  const out = {};
  for (const [k, item] of Object.entries(v).slice(0, lim.k)) { const s = sanitizeTree(item, lim, d + 1); if (s !== undefined) out[k] = s; }
  return Object.keys(out).length ? out : undefined;
}

const validNativeContent = (value, types) => typeof value === "string" || (Array.isArray(value) && value.every((p) => {
  if (!isObj(p) || !types.includes(p.type)) return false;
  if (p.type === "input_image") return typeof p.image_url === "string" && Boolean(p.image_url);
  if (p.type === "image_url") return typeof p.image_url?.url === "string" && Boolean(p.image_url.url);
  if (p.type === "input_file") return typeof p.file_id === "string" && /^file-api-[\w-]+$/.test(p.file_id);
  return typeof (p.type === "refusal" ? p.refusal : p.text) === "string";
}));

function sanitizeNativeProviderState(value) {
  if (!isObj(value) || value.responses === undefined) return {};
  const st = value.responses, fail = () => { throw new Error("providerState.responses invalid"); };
  if (!isObj(st) || typeof st.model !== "string" || !MODEL_RE.test(st.model)
    || typeof st.providerId !== "string" || !/^[\w-]{1,64}$/.test(st.providerId) || !Array.isArray(st.items) || !st.items.length) fail();
  const pending = new Set(), used = new Set();
  for (const item of st.items) {
    if (!isObj(item)) fail();
    if (item.type === "function_call_output") {
      if (!pending.delete(item.call_id) || !validNativeContent(item.output, ["input_text", "input_image"])) fail();
    } else if (item.type === "function_call") {
      if (!isId(item.call_id) || used.has(item.call_id) || typeof item.name !== "string" || !/^[\w-]{1,128}$/.test(item.name) || typeof item.arguments !== "string") fail();
      used.add(item.call_id);
      pending.add(item.call_id);
    } else if (item.type === "web_search_call") {
      if (!isId(item.id) || !["completed", "failed"].includes(item.status)
        || !["search", "deep_search", "read_link", "image_search", "deep_image_search"].includes(item.kind)
        || !isObj(item.action) || !["search", "open_page", "find_in_page"].includes(item.action.type)
        || (item.signature !== undefined && typeof item.signature !== "string")) fail();
    } else if (item.type === "reasoning") {
      if (pending.size || (item.content !== undefined && !validNativeContent(item.content, ["reasoning_text"]))
        || (item.summary !== undefined && !validNativeContent(item.summary, ["summary_text"]))
        || (item.encrypted_content !== undefined && item.encrypted_content !== null && typeof item.encrypted_content !== "string")) fail();
    } else if (item.type === "message" || item.type === undefined) {
      const types = item.role === "user" ? ["input_text", "input_image", "input_file"] : ["output_text", "refusal"];
      if (pending.size || !["assistant", "user"].includes(item.role) || !validNativeContent(item.content, types)) fail();
    } else fail();
  }
  if (pending.size || st.items.at(-1).role !== "assistant") fail();
  return { responses: { model: st.model, providerId: st.providerId, items: structuredClone(st.items) } };
}

function sanitizeCitations(v, p) {
  if (!Array.isArray(v)) return [];
  assert(v.length <= 20, `${p} too many`);
  return v.filter((i) => isObj(i) && typeof i.url === "string" && i.url && i.url.length <= 2048).map((i) => ({
    url: i.url, title: (typeof i.title === "string" ? i.title : "").slice(0, 200),
    ...(typeof i.cited_text === "string" && i.cited_text ? { cited_text: i.cited_text.slice(0, 1000) } : {}),
  }));
}

function sanitizeTools(v, p) {
  if (!Array.isArray(v)) return [];
  assert(v.length <= 20, `${p} too many`);
  return v.reduce((out, item, i) => {
    if (!isObj(item)) return out;
    const id = reqStr(item.id, 128, `${p}[${i}].id invalid`);
    const identifier = normalizeWebBrowsingIdentifier(typeof item.identifier === "string" ? item.identifier.trim() : "");
    assert(identifier && identifier.length <= 200, `${p}[${i}].identifier invalid`);
    const tool = {
      id, identifier, apiName: reqStr(item.apiName, 200, `${p}[${i}].apiName invalid`),
      type: typeof item.type === "string" ? item.type.slice(0, 32) : "builtin",
      status: typeof item.status === "string" ? item.status.slice(0, 32) : "success",
    };
    for (const [k, max] of [["title", 200], ["summary", 8000], ["content", 8000], ["startedAt", 0], ["finishedAt", 0]]) {
      if (typeof item[k] === "string" && item[k]) tool[k] = max ? item[k].slice(0, max) : item[k];
    }
    for (const k of ["arguments", "state"]) { const s = sanitizeTree(item[k], TOOL_LIM); if (s !== undefined) tool[k] = s; }
    const c = sanitizeCitations(item.citations, `${p}[${i}].citations`);
    if (c.length) tool.citations = c;
    return out.push(tool), out;
  }, []);
}

export function sanitizeThinkingTimeline(v, p = "thinkingTimeline") {
  assert(Array.isArray(v) && v.length <= 50, `${p} invalid`);
  return v.reduce((out, s) => {
    if (!isObj(s) || !TIMELINE_KINDS.has(s.kind)) return out;
    const entry = { kind: s.kind, status: s.status === "error" ? "error" : "done" };
    if (typeof s.id === "string" && s.id.length <= 128) entry.id = s.id;
    for (const [k, max] of [["content", 20000], ["query", 2048], ["title", 2048], ["url", 2048], ["message", 2048]]) {
      if (typeof s[k] === "string") entry[k] = s[k].slice(0, max);
    }
    for (const k of ["round", "resultCount"]) if (Number.isFinite(s[k])) entry[k] = s[k];
    if (s.synthetic === true) entry.synthetic = true;
    return out.push(entry), out;
  }, []);
}

function sanitizePart(part, i) {
  if (!isObj(part)) return null;
  const next = {};
  if (typeof part.text === "string") { assert(part.text.length <= 1_048_576, `messages[${i}].parts text too long`); if (part.text) next.text = part.text; }
  if (part.thought === true) next.thought = true;
  if (isObj(part.inlineData)) {
    const d = part.inlineData, fileId = normalizeFileId(d.fileId), url = typeof d.url === "string" ? d.url.trim() : "";
    assert(fileId && isStoredUrl(fileId, url), `messages[${i}].parts image invalid`);
    next.inlineData = {
      fileId, url, mimeType: reqStr(d.mimeType, 128, `messages[${i}].parts image mimeType invalid`),
      ...(typeof d.name === "string" && d.name.trim() ? { name: d.name } : {}),
      ...(Number.isSafeInteger(d.size) && d.size > 0 ? { size: d.size } : {}),
    };
  }
  if (isObj(part.fileData)) {
    const f = part.fileData, fileId = normalizeFileId(f.fileId), url = typeof f.url === "string" ? f.url.trim() : "", size = Number(f.size);
    assert(fileId && isStoredUrl(fileId, url) && Number.isFinite(size) && size >= 0, `messages[${i}].parts file invalid`);
    next.fileData = {
      fileId, url, size,
      name: reqStr(f.name, 200, `messages[${i}].parts file name invalid`),
      mimeType: reqStr(f.mimeType, 128, `messages[${i}].parts file mimeType invalid`),
      extension: reqStr(f.extension, 32, `messages[${i}].parts file extension invalid`).toLowerCase(),
      category: reqStr(f.category, 32, `messages[${i}].parts file category invalid`),
    };
  }
  return Object.keys(next).length ? next : null;
}

export function sanitizeMessage(m, i, { allowContentFallback = false } = {}) {
  assert(isObj(m), `messages[${i}] must be an object`);
  const role = m.role, type = typeof m.type === "string" ? m.type : (allowContentFallback ? "text" : ""), content = typeof m.content === "string" ? m.content : "";
  assert((role === "user" || role === "model") && (type === "text" || type === "parts" || type === "error") && content.length <= 1_048_576, `messages[${i}] invalid`);
  const out = { role, type, content };
  if (typeof m.id === "string") { assert(m.id && m.id.length <= 128, `messages[${i}].id invalid`); out.id = m.id; }
  if (typeof m.thought === "string") { assert(m.thought.length <= 1_048_576, `messages[${i}].thought too long`); if (m.thought) out.thought = m.thought; }
  if (typeof m.model === "string" && m.model.trim()) { const mm = normalizeModelId(m.model.trim()); if (mm.length <= 200 && /^[\w./:-]+$/.test(mm)) out.model = mm; }
  const citations = sanitizeCitations(m.citations, `messages[${i}].citations`), tools = sanitizeTools(m.tools, `messages[${i}].tools`), dt = parseDate(m.createdAt);
  if (citations.length) out.citations = citations;
  if (tools.length) out.tools = tools;
  if (isObj(m.providerState)) {
    const ps = { ...(m.providerState.media !== undefined ? { media: sanitizeTree(m.providerState.media, MEDIA_LIM) } : {}), ...sanitizeNativeProviderState(m.providerState) };
    if (Object.keys(ps).length) out.providerState = ps;
  }
  if (Array.isArray(m.thinkingTimeline) && m.thinkingTimeline.length) {
    const tl = sanitizeThinkingTimeline(m.thinkingTimeline, `messages[${i}].thinkingTimeline`);
    if (tl.length) out.thinkingTimeline = tl;
  }
  const srcParts = Array.isArray(m.parts) && m.parts.length ? m.parts : (allowContentFallback && content ? [{ text: content }] : []);
  assert((allowContentFallback || srcParts.length > 0) && srcParts.length <= 20, `messages[${i}].parts invalid`);
  const parts = srcParts.map((p) => sanitizePart(p, i)).filter(Boolean);
  assert(parts.length > 0, `messages[${i}].parts invalid`);
  out.parts = parts;
  if (dt) out.createdAt = dt;
  return out;
}

function sanitizeMessages(messages, options) {
  if (!Array.isArray(messages)) return [];
  assert(messages.length <= 500, "messages too many (max 500)");
  let total = 0;
  return messages.map((m, i) => {
    const n = sanitizeMessage(m, i, options);
    total += n.content.length + (n.thought?.length || 0) + n.parts.reduce((s, p) => s + (typeof p?.text === "string" ? p.text.length : 0), 0);
    assert(total <= 8_388_608, "messages total text too large");
    return n;
  });
}

export function sanitizeConversationBody(body) {
  assert(isObj(body), "Invalid request body");
  for (const k of Object.keys(body)) assert(UPDATE_KEYS.has(k), "Unsupported field in request body");
  assert((body.messages === undefined || Array.isArray(body.messages)) && (body.pinned === undefined || typeof body.pinned === "boolean") && (body.settings === undefined || isObj(body.settings)), "Invalid conversation field");
  const update = {};
  if (typeof body.title === "string") { assert(body.title.length <= 200, "title too long"); update.title = body.title; }
  if (body.model !== undefined) { const m = typeof body.model === "string" ? normalizeModelId(body.model.trim()) : ""; assert(m && MODEL_RE.test(m), "model invalid"); update.model = m; }
  if (Array.isArray(body.messages)) { update.messages = sanitizeMessages(body.messages); update.updatedAt = Date.now(); }
  if (typeof body.pinned === "boolean") update.pinned = body.pinned;
  if (body.settings && Object.hasOwn(body.settings, "webSearch")) update["settings.webSearch"] = parseWebSearchConfig(body.settings.webSearch);
  return update;
}

export function sanitizeImportedConversation(conv, i, userId) {
  assert(isObj(conv), `conversations[${i}] must be an object`);
  const title = typeof conv.title === "string" ? conv.title : "New Chat", dt = parseDate(conv.updatedAt);
  assert(title.length <= 200, `conversations[${i}].title too long`);
  const out = { userId, title, messages: sanitizeMessages(Array.isArray(conv.messages) ? conv.messages : [], { allowContentFallback: true }), pinned: typeof conv.pinned === "boolean" ? conv.pinned : false };
  if (typeof conv.model === "string" && conv.model.trim()) { const m = normalizeModelId(conv.model.trim()); assert(m.length <= 200 && MODEL_RE.test(m), `conversations[${i}].model invalid`); out.model = m; }
  if (isObj(conv.settings) && Object.hasOwn(conv.settings, "webSearch")) {
    try { out.settings = { webSearch: parseWebSearchConfig(conv.settings.webSearch) }; } catch { throw new Error(`conversations[${i}].settings.webSearch invalid`); }
  }
  if (dt) out.updatedAt = dt;
  return out;
}
