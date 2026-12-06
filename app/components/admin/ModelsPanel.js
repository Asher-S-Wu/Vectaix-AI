"use client";
import { useEffect, useState } from "react";
import { Cable, Cpu, AudioLines } from "lucide-react";
import { useI18n } from "@/lib/client/i18n";
import { AdminConfigSection, AdminField, AdminHeader, AdminNotice, adminRequest } from "./AdminUI";

export default function ModelsPanel() {
  const { t } = useI18n();
  const [config, setConfig] = useState(null), [apiKey, setApiKey] = useState(""), [clearApiKey, setClearApiKey] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  useEffect(() => {
    let active = true;
    adminRequest("/api/admin/models").then((d) => { if (active) setConfig(d.config); }).catch((e) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);
  const update = (key, value) => { setNotice(""); setConfig((cur) => ({ ...cur, [key]: value })); };
  const save = async (e) => {
    e.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const r = await adminRequest("/api/admin/models", { method: "PUT", body: { ...config, apiKey, clearApiKey } });
      setConfig(r.config); setApiKey(""); setClearApiKey(false);
      setNotice(r.config.hasApiKey ? ["DeepSeek 对话服务已保存。", "DeepSeek chat settings saved."] : ["密钥已删除，对话服务已停用。", "Key deleted. Chat service is disabled."]);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <>
      <AdminHeader title={t("DeepSeek 对话服务", "DeepSeek chat service")} description={t("对话、看图、联网、文件理解和语音共用一个 DeepSeek 密钥。", "One DeepSeek key for chat, reasoning, vision, web, documents, and speech.")} />
      <AdminNotice error={error} notice={notice} />
      {!config ? <p role="status" className="py-10 text-sm text-zinc-500">{t("正在读取配置…", "Loading settings…")}</p> : (
        <form onSubmit={save}><fieldset disabled={busy} className="min-w-0">
          <div className="rounded-[14px] border border-[var(--border-color)]">
            <AdminConfigSection title={t("服务连接", "Connection")} description={t("密钥加密保存在服务器。", "Keys are encrypted and stored on the server.")} summary="api.deepseek.com" icon={Cable} defaultOpen>
              <p className="mb-4 text-sm text-zinc-500">{t("使用 DeepSeek 官方服务，模型为 deepseek-flash。", "Uses the official DeepSeek service with deepseek-flash.")}</p>
              <AdminField label="DeepSeek API Key" type="password" autoComplete="new-password" value={apiKey} disabled={clearApiKey} placeholder={config.hasApiKey ? t("已保存，留空保持现有密钥", "Saved; leave blank to keep") : t("输入 DeepSeek API Key", "Enter a DeepSeek API key")} onChange={(e) => setApiKey(e.target.value)} />
              {config.hasApiKey && <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={clearApiKey} onChange={(e) => { setClearApiKey(e.target.checked); setApiKey(""); }} />{t("保存时删除密钥并停用对话服务", "Delete the key and disable chat on save")}</label>}
            </AdminConfigSection>
            <AdminConfigSection title={t("对话设置", "Chat settings")} description={t("搜索、引用和安全审核已接入 DeepSeek。", "Search, citations, and safety checks use DeepSeek.")} summary="DeepSeek Flash" icon={Cpu} defaultOpen>
              <div className="admin-field-grid">
                <AdminField label={t("显示名称", "Display name")} value={config.displayName} required onChange={(e) => update("displayName", e.target.value)} />
                <AdminField label={t("思考强度", "Reasoning effort")}><select value={config.reasoningEffort} onChange={(e) => update("reasoningEffort", e.target.value)}>{[["none", "关闭思考", "Off"], ["low", "轻度", "Low"], ["high", "标准", "High"], ["max", "深入", "Maximum"]].map(([v, zh, en]) => <option key={v} value={v}>{t(zh, en)}</option>)}</select></AdminField>
                <AdminField label={t("单次最大输出", "Maximum output tokens")} type="number" min="256" max="393216" step="1" required value={config.maxOutputTokens} onChange={(e) => update("maxOutputTokens", Number(e.target.value))} />
              </div>
            </AdminConfigSection>
            <AdminConfigSection title={t("对话语音", "Chat voice")} description={t("用于回答朗读和 Agent 配音。独立媒体创作保留现有语音服务。", "For read-aloud and Agent speech. Media studio keeps its existing speech services.")} summary={config.voiceId === "tide" ? t("暗潮 · 男声", "Tide · Male") : t("海星 · 女声", "Stella · Female")} icon={AudioLines} defaultOpen>
              <AdminField label={t("默认音色", "Default voice")}><select value={config.voiceId} onChange={(e) => update("voiceId", e.target.value)}><option value="stella">{t("海星 · 女声", "Stella · Female")}</option><option value="tide">{t("暗潮 · 男声", "Tide · Male")}</option></select></AdminField>
              <p className="mt-2 text-sm text-zinc-500">{t("语音输入每次最长 2 分钟。", "Voice input supports up to 2 minutes.")}</p>
            </AdminConfigSection>
          </div>
          <div className="flex flex-wrap items-center gap-3 py-[18px] md:gap-4"><button type="submit" className="admin-button primary" disabled={busy}>{busy ? t("正在保存…", "Saving…") : t("保存对话设置", "Save chat settings")}</button></div>
        </fieldset></form>
      )}
    </>
  );
}
