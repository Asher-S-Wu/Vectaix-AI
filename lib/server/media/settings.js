import dbConnect from "@/lib/db";
import MediaSettings from "@/models/MediaSettings";
import { applyEncryptedApiKey, decryptSecret, publicSecretConfig } from "@/lib/server/security/secrets.mjs";
import { assertPublicUrl } from "@/lib/server/security/publicUrl.mjs";
import { IMAGE_MODEL, validateImageOptions } from "@/lib/media/shared/models";
import { ELEVENLABS_AUDIO_DEFAULTS, parseElevenLabsSpeechInput } from "@/lib/media/shared/elevenlabsAudio";
import { MINIMAX_AUDIO_DEFAULTS, parseMiniMaxSpeechInput } from "@/lib/media/shared/minimaxAudio";

export const DEFAULT_MEDIA_SETTINGS = { image: { enabled: false, baseUrl: "https://www.micuapi.ai/v1/images", model: IMAGE_MODEL, size: "1024x1024", quality: "low", count: 1 }, audio: { ...ELEVENLABS_AUDIO_DEFAULTS }, minimaxAudio: { ...MINIMAX_AUDIO_DEFAULTS } };
const AUDIO_SECTIONS = { elevenlabs: "audio", minimax: "minimaxAudio" };
const AUDIO_PROVIDERS = {
  audio: { provider: "elevenlabs", label: "ElevenLabs", parse: parseElevenLabsSpeechInput, sampleVoiceId: "JBFqnCBsd6RMkjVDRZzb" },
  minimaxAudio: { provider: "minimax", label: "MiniMax", parse: parseMiniMaxSpeechInput, sampleVoiceId: "male-qn-qingse", baseUrl: MINIMAX_AUDIO_DEFAULTS.baseUrl },
};
const fail = (message, status = 400) => Object.assign(new Error(message), { status, code: status === 503 ? "SERVICE_NOT_CONFIGURED" : "INVALID_MEDIA_SETTINGS" });
const readSettings = async () => (await dbConnect(), MediaSettings.findById("media").lean());
export async function getMediaSettings() { const r = await readSettings(); return Object.fromEntries(Object.keys(DEFAULT_MEDIA_SETTINGS).map((k) => [k, publicSecretConfig(r?.[k], DEFAULT_MEDIA_SETTINGS[k])])); }

export async function saveMediaSettings(body) {
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((k) => !Object.hasOwn(DEFAULT_MEDIA_SETTINGS, k))) throw fail("媒体配置格式无效");
  const previous = await readSettings(), update = {};
  for (const kind of Object.keys(DEFAULT_MEDIA_SETTINGS)) {
    if (!Object.hasOwn(body, kind)) continue;
    const input = body[kind], base = DEFAULT_MEDIA_SETTINGS[kind];
    if (!input || typeof input !== "object" || Array.isArray(input)) throw fail("媒体配置格式无效");
    const allowed = new Set([...Object.keys(base), "apiKey", "clearApiKey", "hasApiKey"]);
    if (Object.keys(input).some((k) => !allowed.has(k))) throw fail("媒体配置包含未知字段");
    const value = { ...(previous?.[kind] || base), ...Object.fromEntries(Object.entries(input).filter(([k]) => Object.hasOwn(base, k))) };
    if (typeof value.enabled !== "boolean") throw fail("请选择是否启用媒体服务");
    if (typeof value.baseUrl !== "string" || value.baseUrl.length > 2048) throw fail("服务地址无效");
    try { const url = await assertPublicUrl(value.baseUrl, { protocols: ["https:"] }); if (url.search || url.hash) throw new Error(); value.baseUrl = url.href.replace(/\/+$/, ""); } catch { throw fail("请填写完整的公开 HTTPS 服务地址"); }
    applyEncryptedApiKey({ target: value, input, previous: previous?.[kind], context: `media:${kind}`, fail, invalidMsg: "密钥格式无效", baseUrlChangedMsg: "切换服务地址时请重新填写密钥" });
    if (kind === "image") Object.assign(value, validateImageOptions(value));
    const audio = AUDIO_PROVIDERS[kind];
    if (audio) {
      if (value.provider !== audio.provider) throw fail(`请选择 ${audio.label} 语音服务`);
      if (audio.baseUrl && value.baseUrl !== audio.baseUrl) throw fail("MiniMax 只能使用国内版地址 https://api.minimax.cn");
      if (typeof value.voiceId !== "string") throw fail("音色编号格式无效");
      const { text: _t, voiceId, ...options } = audio.parse({ ...value, voiceId: value.voiceId || audio.sampleVoiceId, text: "验证音色参数" });
      Object.assign(value, options, { voiceId: value.voiceId && voiceId });
    }
    if (value.enabled && !value.encryptedApiKey) throw fail("启用前请填写服务密钥");
    update[kind] = value;
  }
  if (!Object.keys(update).length) throw fail("请选择要保存的媒体配置");
  const defaults = Object.fromEntries(Object.keys(DEFAULT_MEDIA_SETTINGS).filter((k) => !Object.hasOwn(update, k)).map((k) => [k, structuredClone(DEFAULT_MEDIA_SETTINGS[k])]));
  await MediaSettings.updateOne({ _id: "media" }, { $set: update, $setOnInsert: defaults }, { upsert: true });
  return getMediaSettings();
}
export async function getMediaConnection(kind, { requireEnabled = true } = {}) {
  const value = (await readSettings())?.[kind], audio = AUDIO_PROVIDERS[kind];
  if (audio && value?.provider !== audio.provider) throw fail(`请管理员在后台配置 ${audio.label} 语音服务`, 503);
  if (!value?.encryptedApiKey || (requireEnabled && !value.enabled)) throw fail("请管理员在后台启用并配置媒体服务", 503);
  await assertPublicUrl(value.baseUrl, { protocols: ["https:"] });
  const { encryptedApiKey, ...rest } = value;
  return { ...rest, apiKey: decryptSecret(encryptedApiKey, `media:${kind}`) };
}
export async function getAgentMediaSettings() {
  const [record, { getAdminModelSettings }] = await Promise.all([readSettings(), import("@/lib/server/models/service")]);
  const { config } = await getAdminModelSettings(), settings = config.hasApiKey ? { audio: { provider: "deepseek", voiceId: config.voiceId } } : {};
  if (record?.image?.enabled && record.image.encryptedApiKey) { const { encryptedApiKey: _k, baseUrl: _u, enabled: _e, ...options } = record.image; settings.image = options; }
  return settings;
}
export const getSharedAudioVoice = async (provider) => { const v = (await readSettings())?.[AUDIO_SECTIONS[provider]]; return v?.provider === provider && v.enabled && v.encryptedApiKey && v.voiceId ? v.voiceId : null; };
export const clearSharedVoice = (provider, voiceId) => MediaSettings.updateOne({ _id: "media", [`${AUDIO_SECTIONS[provider]}.voiceId`]: voiceId }, { $set: { [`${AUDIO_SECTIONS[provider]}.voiceId`]: "" } });
