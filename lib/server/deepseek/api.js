import { FormData } from "undici";
import { getModelConnection } from "@/lib/server/models/service";
import { assertPublicUrl, publicFetch } from "@/lib/server/security/publicUrl.mjs";
import { httpError } from "@/lib/server/security/secrets.mjs";

export const deepseekError = (message, status = 502) => httpError(message, status);
export const filePurpose = (name) => (/\.(pdf|doc|docx|ppt|pptx)$/i.test(name) ? "rich_layout_recognition" : "user_data");
export const countSpeechCharacters = (text) => Array.from(text).reduce((n, ch) => n + (/\p{Script=Han}/u.test(ch) ? 2 : 1), 0);
const STATUS_MSG = { 401: "DeepSeek 密钥验证失败，请联系管理员", 403: "DeepSeek 密钥验证失败，请联系管理员", 429: "DeepSeek 请求较多，请稍后再试", 400: "DeepSeek 无法处理这份内容，请检查文件或文字" };

async function request(path, { connection, fetchImpl = publicFetch, signal, body, method = "POST" } = {}) {
  const active = connection || await getModelConnection();
  signal?.throwIfAborted();
  const res = await fetchImpl(`https://api.deepseek.com${path}`, {
    method, body, redirect: "error", signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(270_000)]) : AbortSignal.timeout(270_000),
    headers: { Authorization: `Bearer ${active.provider.apiKey}`, ...(typeof body === "string" ? { "Content-Type": "application/json" } : {}) },
  });
  if (!res.ok) { await res.body?.cancel(); throw httpError(STATUS_MSG[res.status] || "DeepSeek 服务未能完成请求", res.status === 429 ? 429 : res.status === 400 ? 400 : 502, { upstreamRejected: res.status < 500 || ["/v1/tools/search", "/v1/tools/fetch"].includes(path) }); }
  return res;
}
const postForm = (path, fields, options) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.set(k, v); return request(path, { ...options, body: f }); };
const readJson = async (res) => { const d = await res.json(); if (!d || d.error) throw deepseekError("DeepSeek 未能完成处理"); return d; };
export function findWavDataChunk(buf) {
  for (let off = 12; off + 8 <= buf.length;) { const length = buf.readUInt32LE(off + 4); if (buf.toString("ascii", off, off + 4) === "data") return { offset: off, length, available: buf.length - off - 8 }; off += 8 + length + (length % 2); }
  return null;
}
export async function searchDeepSeekWeb(query, options) {
  if (typeof query !== "string" || !query.trim() || Array.from(query).length > 128) throw deepseekError("搜索词需为 1 到 128 个字符", 400);
  const res = await readJson(await request("/v1/tools/search", { ...options, body: JSON.stringify({ query, count: 5, need_content: false }) }));
  if (!Array.isArray(res.results) || res.results.some((i) => typeof i.title !== "string" || typeof i.summary !== "string" || !/^https?:\/\//.test(i.url))) throw deepseekError("DeepSeek 搜索结果无效");
  return res;
}
export async function fetchDeepSeekPage(value, options) {
  if (typeof value !== "string" || value.length > 8192) throw deepseekError("网页地址无效", 400);
  const url = await assertPublicUrl(value), res = await readJson(await request("/v1/tools/fetch", { ...options, body: JSON.stringify({ url: url.href }) }));
  if (typeof res.title !== "string" || typeof res.content !== "string") throw deepseekError("DeepSeek 网页阅读结果无效");
  return { ...res, url: url.href };
}
export async function uploadDeepSeekFile(file, { purpose = filePurpose(file.name), ...options } = {}) {
  const res = await readJson(await postForm("/files", { purpose, file }, options));
  if (typeof res.id !== "string" || !/^file-api-[\w-]+$/.test(res.id)) throw deepseekError("DeepSeek 文件解析结果无效");
  return res;
}
export async function deleteDeepSeekFile(id, options) {
  if (!/^file-api-[\w-]+$/.test(id)) throw deepseekError("DeepSeek 文件编号无效", 400);
  if ((await readJson(await request(`/files/${id}`, { ...options, method: "DELETE" }))).deleted !== true) throw deepseekError("DeepSeek 未确认删除文件");
}
export async function synthesizeDeepSeekSpeech({ text, voiceId }, options) {
  if (typeof text !== "string" || !text.trim()) throw deepseekError("请输入需要朗读的文字", 400);
  if (!["stella", "tide"].includes(voiceId)) throw deepseekError("请选择有效的 DeepSeek 音色", 400);
  if (countSpeechCharacters(text) > 10000 || Buffer.byteLength(text, "utf8") > 60000) throw deepseekError("朗读最多 10000 个字符，汉字按 2 个字符计算", 400);
  const res = await request("/v1/tools/tts", { ...options, body: JSON.stringify({ text, voice_id: voiceId, format: "wav", filter_markdown: false }) });
  if (!res.headers.get("content-type")?.startsWith("audio/wav")) { await res.body?.cancel(); throw deepseekError("DeepSeek 未返回有效音频"); }
  const reader = res.body.getReader(), chunks = []; let size = 0;
  try { for (let n = await reader.read(); !n.done; n = await reader.read()) { if ((size += n.value.length) > 90 * 1024 * 1024) throw deepseekError("合成音频超过大小限制"); chunks.push(n.value); } } catch (e) { await reader.cancel().catch(() => {}); throw e; }
  if (!size) throw deepseekError("DeepSeek 返回的音频为空");
  const audioBuffer = Buffer.concat(chunks);
  if (audioBuffer.length < 44 || audioBuffer.toString("ascii", 0, 4) !== "RIFF" || audioBuffer.toString("ascii", 8, 12) !== "WAVE") throw deepseekError("DeepSeek 未返回有效音频");
  audioBuffer.writeUInt32LE(audioBuffer.length - 8, 4);
  const chunk = findWavDataChunk(audioBuffer);
  if (!chunk) throw deepseekError("DeepSeek 未返回有效音频");
  if (!chunk.available || (chunk.length !== 0xffffffff && (!chunk.length || chunk.length > chunk.available))) throw deepseekError("DeepSeek 返回的音频不完整");
  if (chunk.length === 0xffffffff) audioBuffer.writeUInt32LE(chunk.available, chunk.offset + 4);
  return { audioBuffer, mimeType: "audio/wav" };
}
export async function transcribeDeepSeekSpeech(file, options) {
  if (!(file instanceof File) || !file.size || file.size > 8 * 1024 * 1024) throw deepseekError("录音文件需在 8 MB 以内", 400);
  const res = await readJson(await postForm("/v1/tools/asr", { file }, options));
  if (typeof res.text !== "string") throw deepseekError("DeepSeek 语音识别结果无效");
  return { text: res.text };
}
export async function recognizeDeepSeekDocument(file, options) {
  const res = await readJson(await postForm("/v1/tools/ocr", { purpose: "text_recognition", file }, options));
  if (!Number.isSafeInteger(res.page_count) || !Array.isArray(res.pages) || res.pages.length !== res.page_count || res.pages.some((p, i) => p.index !== i || typeof p.text !== "string" || !["stop", "length"].includes(p.finish_reason))) throw deepseekError("DeepSeek 文档识别结果无效");
  return res;
}
