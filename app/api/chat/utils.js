import { normalizeFileId } from '@/lib/shared/fileIds';
import { httpError } from '@/app/api/_helpers';

const LIMITS = { messages: 500, chars: 1_048_576, parts: 20, id: 128, total: 8_388_608 };
const FILE_LIMITS = [['name', 200], ['mimeType', 128], ['extension', 32], ['category', 32]];
const DAY_TYPES = { 0: '工作日', 1: '周末', 2: '节日', 3: '调休' };
const WEEK_DAYS = { 1: '周一', 2: '周二', 3: '周三', 4: '周四', 5: '周五', 6: '周六', 7: '周日' };
let holidayCache = { date: '', holiday: null, festival: null };

export const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;
export const generateMessageId = () => `msg_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

function normalizePart(part) {
  if (!part || typeof part !== 'object') return null;
  const out = {};
  if (isNonEmptyString(part.text)) out.text = part.text;
  if (part.thought === true) out.thought = true;
  const inline = part.inlineData;
  const inlineId = inline && typeof inline === 'object' ? normalizeFileId(inline.fileId) : null;
  if (inlineId && isNonEmptyString(inline.url)) {
    out.inlineData = {
      fileId: inlineId, url: inline.url, mimeType: isNonEmptyString(inline.mimeType) ? inline.mimeType : 'image/jpeg',
      ...(isNonEmptyString(inline.name) ? { name: inline.name } : {}),
      ...(Number.isSafeInteger(inline.size) && inline.size > 0 ? { size: inline.size } : {}),
    };
  }
  const file = part.fileData;
  const fileId = file && typeof file === 'object' ? normalizeFileId(file.fileId) : null;
  const size = file ? Number(file.size) : NaN;
  if (fileId && [file.url, file.name, file.mimeType, file.extension, file.category].every(isNonEmptyString) && Number.isFinite(size) && size >= 0) {
    out.fileData = { fileId, url: file.url, name: file.name, mimeType: file.mimeType, size, extension: file.extension, category: file.category };
  }
  return Object.keys(out).length ? out : null;
}

export function getStoredPartsFromMessage(msg) {
  if (!msg || typeof msg !== 'object') return null;
  const normalized = Array.isArray(msg.parts) ? msg.parts.map(normalizePart).filter(Boolean) : [];
  return normalized.length ? normalized : (isNonEmptyString(msg.content) ? [{ text: msg.content }] : null);
}

export function sanitizeStoredMessagesStrict(messages) {
  if (!Array.isArray(messages)) throw httpError('messages must be an array');
  if (messages.length > LIMITS.messages) throw httpError(`messages too many (max ${LIMITS.messages})`);
  let total = 0;
  return messages.map((msg, i) => {
    const parts = (msg?.role === 'user' || msg?.role === 'model') ? getStoredPartsFromMessage(msg) : null;
    if (!parts?.length) throw httpError(`messages[${i}] invalid`);
    const out = { role: msg.role, content: typeof msg.content === 'string' ? msg.content : '', type: typeof msg.type === 'string' ? msg.type : 'parts', parts };
    if (isNonEmptyString(msg.id) && msg.id.length <= LIMITS.id) out.id = msg.id;
    if (isNonEmptyString(msg.thought)) out.thought = msg.thought;
    for (const k of ['citations', 'tools', 'thinkingTimeline']) if (Array.isArray(msg[k]) && msg[k].length) out[k] = msg[k];
    if (msg.providerState && typeof msg.providerState === 'object') out.providerState = msg.providerState;
    if (out.content.length > LIMITS.chars) throw httpError(`messages[${i}].content too long`);
    if (out.thought && out.thought.length > LIMITS.chars) throw httpError(`messages[${i}].thought too long`);
    if (parts.length > LIMITS.parts) throw httpError(`messages[${i}].parts too many`);
    parts.forEach((part, pi) => {
      if (typeof part.text === 'string') { if (part.text.length > LIMITS.chars) throw httpError(`messages[${i}].parts[${pi}].text too long`); total += part.text.length; }
      if (part.fileData?.url) for (const [f, max] of FILE_LIMITS) if (!isNonEmptyString(part.fileData[f]) || part.fileData[f].length > max) throw httpError(`messages[${i}].parts[${pi}].file ${f} invalid`);
    });
    total += out.content.length + (out.thought?.length || 0);
    if (total > LIMITS.total) throw httpError('messages total text too large');
    return out;
  });
}

const fetchJsonSafe = async (url) => { try { const r = await fetch(url, { signal: AbortSignal.timeout(3000) }); return r.ok ? await r.json() : null; } catch { return null; } };

export async function injectCurrentTimeSystemReminder(systemText) {
  if (typeof systemText !== 'string' || systemText.includes('<system-reminder>')) return systemText;
  const p = Object.fromEntries(new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  if (holidayCache.date !== date) {
    const [h, f] = await Promise.all([fetchJsonSafe(`https://timor.tech/api/holiday/info/${date}`), fetchJsonSafe(`https://festival.wifilu.com/festival.php?format=json&date=${date}`)]);
    holidayCache = { date, holiday: h?.code === 0 ? h : null, festival: f };
  }
  const { holiday, festival } = holidayCache;
  const info = [
    holiday?.type && `今日类型：${DAY_TYPES[holiday.type.type] ?? '未知'}（${WEEK_DAYS[holiday.type.week] ?? holiday.type.name ?? ''}）`,
    holiday?.holiday && (holiday.holiday.holiday ? `今日是法定节假日「${holiday.holiday.name}」（${holiday.holiday.wage}倍工资）` : `今日是「${holiday.holiday.name}」（调休，${holiday.holiday.target ? `为${holiday.holiday.target}补班` : '补班日'}）`),
    festival?.lunar_year && festival.lunar_month && festival.lunar_day && `农历：${festival.lunar_year}年${festival.lunar_month}${festival.lunar_day}`,
    festival?.solar_term && `节气：${festival.solar_term}`, festival?.festival && `节日：${festival.festival}`,
  ].filter(Boolean).join('；');
  return `${systemText}\n\n<system-reminder>\n当前日期：${date}（时区：Asia/Shanghai）。你必须以此为准进行判断与回答。${info ? `\n${info}` : ''}\n</system-reminder>`;
}
