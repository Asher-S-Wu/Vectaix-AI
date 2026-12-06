"use client";
import { useEffect, useState } from "react";
import { AudioLines, ImagePlus } from "lucide-react";
import { useI18n } from "@/lib/client/i18n";
import { AdminConfigSection, AdminField, AdminNotice, adminRequest } from "./AdminUI";
import { IMAGE_MODELS, getImageModelConfig } from "@/lib/media/shared/models";
import { ELEVENLABS_AUDIO_FORMATS, ELEVENLABS_AUDIO_SAMPLE_RATES, ELEVENLABS_AUDIO_MODEL_LABEL } from "@/lib/media/shared/elevenlabsAudio";
import { MINIMAX_AUDIO_BITRATES, MINIMAX_AUDIO_EMOTIONS, MINIMAX_AUDIO_FORMATS, MINIMAX_AUDIO_MODEL_LABEL, MINIMAX_AUDIO_SAMPLE_RATES, MINIMAX_LANGUAGE_BOOSTS, MINIMAX_SOUND_EFFECTS, MINIMAX_TEXT_NORMALIZATION_MODES } from "@/lib/media/shared/minimaxAudio";
import { useMiniMaxLabels } from "../media/audioProviders";

const SECTIONS = ["image", "audio", "minimaxAudio"];
const emptyKeys = () => ({ image: "", audio: "", minimaxAudio: "" });
const numVal = (v) => (v === "" ? "" : Number(v));

export default function MediaSettingsPanel() {
  const { t, locale, formatNumber } = useI18n();
  const minimaxLabels = useMiniMaxLabels();
  const [config, setConfig] = useState(null);
  const [keys, setKeys] = useState(emptyKeys);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    adminRequest("/api/admin/media").then((d) => { if (active) setConfig(d.config); }).catch((e) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);
  const update = (sec, field, val) => setConfig((cur) => ({ ...cur, [sec]: { ...cur[sec], [field]: val } }));
  const save = async (e) => {
    e.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const body = { audioProvider: config.audioProvider, ...Object.fromEntries(SECTIONS.map((s) => { const { hasApiKey: _h, ...vals } = config[s]; return [s, { ...vals, ...(keys[s] ? { apiKey: keys[s] } : {}) }]; })) };
      const data = await adminRequest("/api/admin/media", { method: "PUT", body });
      setConfig(data.config); setKeys(emptyKeys());
      setNotice(["媒体设置已保存，所有用户的 Vectaix AI 将使用这些服务。", "Media settings saved. Vectaix AI will use these services for all users."]);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  const sel = (sec, field, label, opts, parse = (v) => v) => <AdminField label={label}><select value={config[sec][field]} onChange={(e) => update(sec, field, parse(e.target.value))}>{opts.map(([v, txt]) => <option key={v} value={v}>{txt}</option>)}</select></AdminField>;
  const num = (sec, field, label, min, max, step) => <AdminField label={label} type="number" min={min} max={max} step={step} value={config[sec][field]} onChange={(e) => update(sec, field, numVal(e.target.value))} />;
  const voiceField = (sec) => <AdminField label={t("默认音色 ID", "Default voice ID")} value={config[sec].voiceId} onChange={(e) => update(sec, "voiceId", e.target.value)} hint={t("可以在语音工作区中创建与选择音色。", "Create and select voices in the audio workspace.")} />;
  const details = {
    image: { title: t("图片服务", "Image service"), description: t("图片生成与编辑，设置默认尺寸和张数。", "Generate and edit images; set the default size and count."), model: config && getImageModelConfig(config.image.model, locale).name, icon: ImagePlus },
    audio: { title: t("ElevenLabs 语音服务", "ElevenLabs speech service"), description: t("语音合成、声音复刻与朗读，设置默认音色和语速。", "Generate speech, clone voices, and read aloud; set the default voice and speed."), model: ELEVENLABS_AUDIO_MODEL_LABEL, icon: AudioLines },
    minimaxAudio: { title: t("MiniMax 语音服务", "MiniMax speech service"), description: t("国内版 Speech 2.8 HD，提供系统音色、声音复刻与朗读。声音复刻需要 MiniMax 账户先完成实名认证。", "Speech 2.8 HD (China) with built-in voices, voice cloning, and read-aloud. Voice cloning requires a verified MiniMax account."), model: MINIMAX_AUDIO_MODEL_LABEL, icon: AudioLines },
  };
  return (
    <>
      <AdminNotice error={error} notice={notice} />
      {config ? (
        <form onSubmit={save}><fieldset disabled={busy} className="min-w-0">
          <div className="rounded-[14px] border border-[var(--border-color)]">
            {SECTIONS.map((sec) => (
              <AdminConfigSection key={sec} title={details[sec].title} description={details[sec].description} icon={details[sec].icon} summary={<><span className={`inline-flex items-center gap-1.5 before:h-1.5 before:w-1.5 before:rounded-full before:bg-current before:content-[''] ${config[sec].enabled ? "text-[var(--primary)]" : "text-[var(--text-muted)]"}`}>{config[sec].enabled ? t("已启用", "Enabled") : t("已停用", "Disabled")}</span><span>{details[sec].model}</span></>}>
                <label className="mb-5 flex w-fit items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-primary" checked={config[sec].enabled} onChange={(e) => update(sec, "enabled", e.target.checked)} />{t("启用", "Enable")}</label>
                <div className="admin-field-grid">
                  <AdminField label={t("API 地址", "API URL")} type="url" value={config[sec].baseUrl} onChange={(e) => update(sec, "baseUrl", e.target.value)} required={config[sec].enabled} readOnly={sec === "minimaxAudio"} hint={sec === "minimaxAudio" ? t("固定使用 MiniMax 国内版，API Key 在 platform.minimaxi.com 创建。", "Uses the MiniMax China platform. Create the API key at platform.minimaxi.com.") : undefined} />
                  <AdminField label="API Key" type="password" autoComplete="new-password" value={keys[sec]} onChange={(e) => setKeys((c) => ({ ...c, [sec]: e.target.value }))} placeholder={config[sec].hasApiKey ? t("已安全保存，留空保持", "Saved securely; leave blank to keep") : t("输入 API Key", "Enter an API key")} />
                </div>
                {sec === "image" ? (
                  <div className="admin-field-grid">
                    <AdminField label={t("图片模型", "Image model")}>
                      <select value={config.image.model} onChange={(e) => { const next = e.target.value; update("image", "model", next); const sizes = getImageModelConfig(next, locale).sizes; if (!sizes.some((s) => s.id === config.image.size)) update("image", "size", sizes[0].id); }}>
                        {IMAGE_MODELS.map((m) => <option key={m.id} value={m.id}>{m.name} · {m.id.endsWith("flare") ? t("速度", "Speed") : t("质量", "Quality")}</option>)}
                      </select>
                    </AdminField>
                    {sel("image", "size", t("默认尺寸", "Default size"), getImageModelConfig(config.image.model, locale).sizes.map((s) => [s.id, s.label]))}
                    {num("image", "count", t("默认张数", "Default image count"), 1, 4, 1)}
                  </div>
                ) : sec === "audio" ? (
                  <div className="admin-field-grid">
                    {voiceField("audio")}
                    <AdminField label={t("音频格式", "Audio format")}><select value={config.audio.format} onChange={(e) => { update("audio", "format", e.target.value); if (!ELEVENLABS_AUDIO_SAMPLE_RATES[e.target.value].includes(config.audio.sampleRate)) update("audio", "sampleRate", 44100); }}>{ELEVENLABS_AUDIO_FORMATS.map((f) => <option key={f} value={f}>{f.toUpperCase()}</option>)}</select></AdminField>
                    {num("audio", "speed", t("语速", "Speed"), 0.7, 1.2, 0.05)}
                    {sel("audio", "sampleRate", t("采样率", "Sample rate"), ELEVENLABS_AUDIO_SAMPLE_RATES[config.audio.format].map((r) => [r, `${formatNumber(r)} Hz`]), Number)}
                    {num("audio", "stability", t("稳定度", "Stability"), 0, 1, 0.05)}
                    {num("audio", "similarityBoost", t("相似度", "Similarity"), 0, 1, 0.05)}
                    {num("audio", "style", t("风格强度", "Style intensity"), 0, 1, 0.05)}
                    <AdminField label={t("说话人增强", "Speaker boost")}><input type="checkbox" className="h-4 w-4 accent-primary" checked={config.audio.useSpeakerBoost} onChange={(e) => update("audio", "useSpeakerBoost", e.target.checked)} /></AdminField>
                  </div>
                ) : (
                  <div className="admin-field-grid">
                    {voiceField("minimaxAudio")}
                    {sel("minimaxAudio", "format", t("音频格式", "Audio format"), MINIMAX_AUDIO_FORMATS.map((f) => [f, f.toUpperCase()]))}
                    {sel("minimaxAudio", "sampleRate", t("采样率", "Sample rate"), MINIMAX_AUDIO_SAMPLE_RATES.map((r) => [r, `${formatNumber(r)} Hz`]), Number)}
                    {config.minimaxAudio.format === "mp3" && sel("minimaxAudio", "bitrate", t("比特率", "Bitrate"), MINIMAX_AUDIO_BITRATES.map((r) => [r, `${formatNumber(r / 1000)} kbps`]), Number)}
                    {num("minimaxAudio", "speed", t("语速", "Speed"), 0.5, 2, 0.05)}
                    {num("minimaxAudio", "volume", t("音量", "Volume"), 0.1, 10, 0.1)}
                    {num("minimaxAudio", "pitch", t("语调", "Pitch"), -12, 12, 1)}
                    {sel("minimaxAudio", "emotion", t("情绪", "Emotion"), MINIMAX_AUDIO_EMOTIONS.map((v) => [v, minimaxLabels.emotions[v]]))}
                    {sel("minimaxAudio", "languageBoost", t("语言增强", "Language boost"), Object.keys(MINIMAX_LANGUAGE_BOOSTS).map((v) => [v, minimaxLabels.language(v)]))}
                    {sel("minimaxAudio", "soundEffect", t("音效", "Sound effect"), MINIMAX_SOUND_EFFECTS.map((v) => [v, minimaxLabels.soundEffects[v]]))}
                    {sel("minimaxAudio", "textNormalization", t("数字与符号读法", "Numbers and symbols"), MINIMAX_TEXT_NORMALIZATION_MODES.map((v) => [v, minimaxLabels.textNormalization[v]]))}
                  </div>
                )}
              </AdminConfigSection>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3 py-[18px] md:gap-4"><button type="submit" className="admin-button primary" disabled={busy}>{busy ? t("正在保存…", "Saving…") : t("保存媒体设置", "Save media settings")}</button></div>
        </fieldset></form>
      ) : error ? <button type="button" className="admin-button" onClick={() => window.location.reload()}>{t("重新加载", "Reload")}</button> : <p role="status" className="py-8 text-sm text-zinc-500">{t("正在读取媒体配置…", "Loading media settings…")}</p>}
    </>
  );
}
