const SECTIONS = ["conversations", "projects", "files", "settings"];
const API_REF_RE = /\/api\/(files|projects|conversations)\/([0-9a-f-]{24,36})(?![0-9a-f-])/gi;
const pick = (item, keys) => Object.fromEntries(keys.filter((k) => item?.[k] !== undefined).map((k) => [k, item[k]]));

export const selectSections = (v) => { if (!Array.isArray(v) || !v.length || v.some((x) => !SECTIONS.includes(x))) throw new Error("请选择有效的备份内容"); return [...new Set(v)]; };
export const safeSettings = (s, { includeFiles = true } = {}) => ({
  ...pick(s, ["nickname", "chatSystemPrompt", ...(includeFiles ? ["avatarFileId"] : [])]),
  assistant: pick(s?.assistant, ["name", "language", "style", "instructions", ...(includeFiles ? ["avatarFileId"] : [])]),
  appearance: pick(s?.appearance, ["themeMode", "fontSize", "completionSoundVolume"]),
  systemPrompts: (s?.systemPrompts || []).map((p) => pick(p, ["name", "content"])),
});
export const safeMediaSettings = (v) => Object.fromEntries([["image", ["model", "size", "quality", "count"]], ["audio", ["provider", "voiceId", "model", "format", "sampleRate", "speed", "volume", "temperature", "topP"]]].filter(([g]) => v?.[g] && typeof v[g] === "object").map(([g, fields]) => [g, Object.fromEntries(Object.entries(pick(v[g], fields)).filter(([, x]) => ["string", "number", "boolean"].includes(typeof x)))]));
export const safeConversation = (item) => ({
  ...pick(item, ["_id", "title", "projectId", "model", "pinned", "updatedAt"]), settings: pick(item.settings, ["webSearch"]),
  messages: (item.messages || []).map((m) => {
    const msg = pick(m, ["id", "role", "content", "thought", "type", "parts", "createdAt", "artifacts", "citations"]), md = m.providerState?.media;
    if (md) msg.providerState = { media: { ...safeMediaSettings({ image: md }).image, ...(md.type === "image" ? { type: "image" } : {}), ...(md.options ? { options: safeMediaSettings({ image: md.options }).image } : {}) } };
    return msg;
  }),
});
export function rewriteReferences(v, map) {
  if (typeof v === "string") return map.has(v) ? map.get(v) : v.replace(API_REF_RE, (full, s, id) => (map.has(id) ? `/api/${s}/${map.get(id)}` : full));
  if (Array.isArray(v)) return v.map((i) => rewriteReferences(i, map));
  return v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, i]) => [k, rewriteReferences(i, map)])) : v;
}
export function nextScheduleRun(s, now = new Date()) {
  const local = new Date(now.getTime() + 8 * 3600_000), next = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), s.hour, s.minute));
  if (next <= local) next.setUTCDate(next.getUTCDate() + 1);
  if (s.frequency === "weekly") while (next.getUTCDay() !== s.weekday) next.setUTCDate(next.getUTCDate() + 1);
  return new Date(next.getTime() - 8 * 3600_000);
}
export function validateManifest(manifest, entries) {
  if (manifest?.format !== "vrelay-backup" || manifest.version !== 1) throw new Error("不支持的备份格式");
  selectSections(manifest.selection);
  for (const key of ["conversations", "projects", "files", "folders", "documents"]) {
    if (!Array.isArray(manifest[key]) || manifest[key].length > 100000) throw new Error("备份目录无效");
    const ids = new Set();
    for (const item of manifest[key]) { if (!/^[a-f0-9]{24}$/.test(item._id) || ids.has(item._id)) throw new Error("备份包含无效或重复记录"); ids.add(item._id); }
  }
  const fileIds = new Set();
  for (const f of manifest.files) {
    if (!/^[a-f0-9-]{36}$/i.test(f.fileId) || fileIds.has(f.fileId)) throw new Error("备份文件编号无效");
    fileIds.add(f.fileId);
    const data = entries.get(`files/${f.fileId}`);
    if (!data || data.size !== f.size) throw new Error("备份文件内容缺失或大小不符");
  }
  const folders = new Map(manifest.folders.map((f) => [f._id, f])), checked = new Set();
  for (const folder of manifest.folders) {
    const chain = new Set();
    for (let id = folder._id; id && !checked.has(id); id = folders.get(id).parentId) { if (!folders.has(id) || chain.has(id)) throw new Error("文件夹层级无效"); chain.add(id); }
    for (const id of chain) checked.add(id);
  }
  validateDependencies(manifest);
  return Object.fromEntries(SECTIONS.map((k) => [k, k === "settings" ? Number(Boolean(manifest.settings)) : manifest[k].length]));
}
export function validateDependencies(manifest) {
  const ids = Object.fromEntries(["projects", "conversations", "files"].map((k) => [k, new Set(manifest[k].map((i) => (k === "files" ? i.fileId : i._id)))]));
  const missing = new Set(), need = (sec, id) => { if (id && !ids[sec].has(id)) missing.add(sec); };
  for (const c of manifest.conversations) need("projects", c.projectId);
  for (const d of manifest.documents) { need("projects", d.projectId); need("conversations", d.conversationId); need("files", d.fileId); }
  for (const f of manifest.files) if (f.ownerType === "project" || f.ownerType === "conversation") need(`${f.ownerType}s`, f.ownerId);
  const visit = (v) => {
    if (typeof v === "string") for (const m of v.matchAll(API_REF_RE)) need(m[1], m[2]);
    else if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === "object") for (const [k, i] of Object.entries(v)) k === "fileId" || k === "avatarFileId" ? need("files", i) : visit(i);
  };
  for (const k of ["conversations", "projects", "settings"]) visit(manifest[k]);
  if (missing.size) {
    const labels = { projects: "项目", conversations: "对话", files: "文件" }, unsel = [...missing].filter((k) => !manifest.selection.includes(k));
    const list = (unsel.length ? unsel : [...missing]).map((k) => labels[k]).join("、");
    throw Object.assign(new Error(unsel.length ? `所选内容引用了${list}，请同时选择这些内容` : `关联的${list}缺失，请先清理失效引用再备份`), { status: 400 });
  }
}
