import { getModelConnection } from '@/lib/server/models/service';
import { publicFetch } from '@/lib/server/integrations/network.mjs';
import { FormData } from 'undici';
import { assertPublicUrl } from '@/lib/server/security/publicUrl.mjs';

export function deepseekError(message, status = 502) { return Object.assign(new Error(message), { status, publicMessage: true }); }

export async function deepseekRequest(path, { connection, fetchImpl = publicFetch, signal, body, method = 'POST', onDispatched } = {}) {
  const active = connection || await getModelConnection();
  signal?.throwIfAborted();
  onDispatched?.();
  const response = await fetchImpl(`https://api.deepseek.com${path}`, {
    method, body, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(270000)]) : AbortSignal.timeout(270000), redirect: 'error',
    headers: { Authorization: `Bearer ${active.provider.apiKey}`, ...(typeof body === 'string' ? { 'Content-Type': 'application/json' } : {}) },
  });
  if (!response.ok) {
    await response.body?.cancel();
    const message = response.status === 401 || response.status === 403 ? 'DeepSeek 密钥验证失败，请联系管理员' : response.status === 429 ? 'DeepSeek 请求较多，请稍后再试' : response.status === 400 ? 'DeepSeek 无法处理这份内容，请检查文件或文字' : 'DeepSeek 服务未能完成请求';
    throw Object.assign(deepseekError(message, response.status === 429 ? 429 : response.status === 400 ? 400 : 502), { upstreamRejected: response.status < 500 || ['/v1/tools/search', '/v1/tools/fetch'].includes(path) });
  }
  return response;
}

async function readJson(response) {
  const result = await response.json();
  if (!result || result.error) throw deepseekError('DeepSeek 未能完成处理');
  return result;
}

export function filePurpose(name) { return /\.(pdf|doc|docx|ppt|pptx)$/i.test(name) ? 'rich_layout_recognition' : 'user_data'; }

export async function searchDeepSeekWeb(query, options) {
  if (typeof query !== 'string' || !query.trim() || Array.from(query).length > 128) throw deepseekError('搜索词需为 1 到 128 个字符', 400);
  const response = await deepseekRequest('/v1/tools/search', { ...options, body: JSON.stringify({ query, count: 5, need_content: false }) });
  const result = await readJson(response);
  if (!Array.isArray(result.results) || result.results.some(item => typeof item.title !== 'string' || typeof item.summary !== 'string' || !/^https?:\/\//.test(item.url))) throw deepseekError('DeepSeek 搜索结果无效');
  return { ...result, requestId: response.headers.get('x-request-id') };
}

export async function fetchDeepSeekPage(value, options) {
  if (typeof value !== 'string' || value.length > 8192) throw deepseekError('网页地址无效', 400);
  const url = await assertPublicUrl(value);
  const response = await deepseekRequest('/v1/tools/fetch', { ...options, body: JSON.stringify({ url: url.href }) });
  const result = await readJson(response);
  if (typeof result.title !== 'string' || typeof result.content !== 'string') throw deepseekError('DeepSeek 网页阅读结果无效');
  return { ...result, url: url.href, requestId: response.headers.get('x-request-id') };
}

export async function uploadDeepSeekFile(file, { purpose = filePurpose(file.name), ...options } = {}) {
  const form = new FormData();
  form.set('purpose', purpose);
  form.set('file', file);
  const result = await readJson(await deepseekRequest('/files', { ...options, body: form }));
  if (typeof result.id !== 'string' || !/^file-api-[\w-]+$/.test(result.id)) throw deepseekError('DeepSeek 文件解析结果无效');
  return result;
}

export async function deleteDeepSeekFile(id, options) {
  if (!/^file-api-[\w-]+$/.test(id)) throw deepseekError('DeepSeek 文件编号无效', 400);
  const response = await deepseekRequest(`/files/${id}`, { ...options, method: 'DELETE' });
  const result = await readJson(response);
  if (result.deleted !== true) throw deepseekError('DeepSeek 未确认删除文件');
}

export function countSpeechCharacters(text) { return Array.from(text).reduce((count, char) => count + (/\p{Script=Han}/u.test(char) ? 2 : 1), 0); }

export async function synthesizeDeepSeekSpeech({ text, voiceId }, options) {
  if (typeof text !== 'string' || !text.trim()) throw deepseekError('请输入需要朗读的文字', 400);
  if (!['stella', 'tide'].includes(voiceId)) throw deepseekError('请选择有效的 DeepSeek 音色', 400);
  const characters = countSpeechCharacters(text);
  if (characters > 10000 || Buffer.byteLength(text, 'utf8') > 60000) throw deepseekError('朗读最多 10000 个计费字符，汉字按 2 个字符计算', 400);
  const response = await deepseekRequest('/v1/tools/tts', { ...options, body: JSON.stringify({ text, voice_id: voiceId, format: 'wav', filter_markdown: false }) });
  if (!response.headers.get('content-type')?.startsWith('audio/wav')) { await response.body?.cancel(); throw deepseekError('DeepSeek 未返回有效音频'); }
  const reader = response.body.getReader();
  const chunks = []; let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 90 * 1024 * 1024) throw deepseekError('合成音频超过大小限制');
      chunks.push(value);
    }
  } catch (error) { await reader.cancel().catch(() => {}); throw error; }
  if (!size) throw deepseekError('DeepSeek 返回的音频为空');
  const audioBuffer = Buffer.concat(chunks);
  if (audioBuffer.length < 44 || audioBuffer.toString('ascii', 0, 4) !== 'RIFF' || audioBuffer.toString('ascii', 8, 12) !== 'WAVE') throw deepseekError('DeepSeek 未返回有效音频');
  audioBuffer.writeUInt32LE(audioBuffer.length - 8, 4);
  let hasAudio = false;
  for (let offset = 12; offset + 8 <= audioBuffer.length;) {
    const length = audioBuffer.readUInt32LE(offset + 4);
    if (audioBuffer.toString('ascii', offset, offset + 4) === 'data') {
      const available = audioBuffer.length - offset - 8;
      if (!available || (length !== 0xffffffff && (!length || length > available))) throw deepseekError('DeepSeek 返回的音频不完整');
      if (length === 0xffffffff) audioBuffer.writeUInt32LE(available, offset + 4);
      hasAudio = true;
      break;
    }
    offset += 8 + length + (length % 2);
  }
  if (!hasAudio) throw deepseekError('DeepSeek 未返回有效音频');
  return { audioBuffer, characters, mimeType: 'audio/wav', requestId: response.headers.get('x-request-id') };
}

export async function transcribeDeepSeekSpeech(file, options) {
  if (!(file instanceof File) || !file.size || file.size > 8 * 1024 * 1024) throw deepseekError('录音文件需在 8 MB 以内', 400);
  const form = new FormData(); form.set('file', file);
  const result = await readJson(await deepseekRequest('/v1/tools/asr', { ...options, body: form }));
  if (typeof result.text !== 'string' || !Number.isSafeInteger(result.duration_ms) || result.duration_ms < 0 || result.duration_ms > 120000 || typeof result.request_id !== 'string') throw deepseekError('DeepSeek 语音识别结果无效');
  return result;
}

export async function recognizeDeepSeekDocument(file, options) {
  const form = new FormData(); form.set('purpose', 'text_recognition'); form.set('file', file);
  const result = await readJson(await deepseekRequest('/v1/tools/ocr', { ...options, body: form }));
  if (!Number.isSafeInteger(result.page_count) || !Array.isArray(result.pages) || result.pages.length !== result.page_count || result.pages.some((page, index) => page.index !== index || typeof page.text !== 'string' || !['stop', 'length'].includes(page.finish_reason))) throw deepseekError('DeepSeek 文档识别结果无效');
  return result;
}
