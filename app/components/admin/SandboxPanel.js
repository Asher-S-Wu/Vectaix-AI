"use client";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/client/i18n";
import { AdminField, AdminHeader, AdminNotice, AdminSubheader, adminRequest } from "./AdminUI";
import { Checkbox } from "../settings/SettingsUI";

const numVal = (v) => (v === "" ? "" : Number(v));

export default function SandboxPanel() {
  const { t } = useI18n();
  const [config, setConfig] = useState(null), [apiKey, setApiKey] = useState(""), [clearApiKey, setClearApiKey] = useState(false);
  const [dirty, setDirty] = useState(false), [busy, setBusy] = useState(""), [error, setError] = useState(""), [notice, setNotice] = useState(""), [testOutput, setTestOutput] = useState("");
  useEffect(() => {
    const c = new AbortController();
    adminRequest("/api/admin/sandbox", { signal: c.signal }).then((d) => { if (!c.signal.aborted) setConfig(d.config); }).catch((e) => { if (!c.signal.aborted) setError(e.message); });
    return () => c.abort();
  }, []);
  const changed = () => { setDirty(true); setNotice(""); setTestOutput(""); };
  const update = (k, v) => { changed(); setConfig((c) => ({ ...c, [k]: v })); };
  const run = async (name, fn) => { setBusy(name); setError(""); setNotice(""); setTestOutput(""); try { await fn(); } catch (e) { setError(e.message); } finally { setBusy(""); } };
  const save = (e) => {
    e.preventDefault();
    run("save", async () => {
      const { enabled, environmentId, timeoutSeconds, cpu, memoryGB, setupCommand } = config;
      const r = await adminRequest("/api/admin/sandbox", { method: "PUT", body: { enabled, environmentId, timeoutSeconds, cpu, memoryGB, setupCommand, ...(apiKey ? { apiKey } : {}), clearApiKey } });
      setConfig(r.config); setApiKey(""); setClearApiKey(false); setDirty(false);
      setNotice(["沙盒设置已保存，对所有用户的新任务生效。", "Sandbox settings saved. They apply to new tasks for all users."]);
    });
  };
  const testSandbox = () => run("test", async () => {
    const r = await adminRequest("/api/admin/sandbox", { method: "POST" });
    setTestOutput(r.output);
    setNotice(["连接正常，Python 测试已完成。", "Connected. The Python test completed."]);
  });
  return (
    <>
      <AdminHeader title={t("云端沙盒", "Cloud sandbox")} description={t("让 Vectaix AI 在 Railway 执行 Python 和技能脚本，将结果文件交付到对话。", "Let Vectaix AI run Python and skill scripts on Railway and deliver files in the chat.")} />
      <AdminNotice error={error} notice={notice} />
      {!config ? (
        error ? <button type="button" className="admin-button" onClick={() => window.location.reload()}>{t("重新加载", "Reload")}</button>
          : <p role="status" className="py-10 text-sm text-zinc-500">{t("正在读取沙盒配置…", "Loading sandbox settings…")}</p>
      ) : (
        <form onSubmit={save}>
          <fieldset disabled={Boolean(busy)} className="min-w-0 space-y-6">
            <section className="border-t border-[var(--border-color)] py-[26px]">
              <AdminSubheader title={t("Railway 原生沙盒", "Railway Sandboxes")} description={t("每个任务创建独立环境，结束后回收，使用 Railway 的计算资源。", "Each task gets its own environment on Railway, which is removed when the task ends.")} />
              <Checkbox checked={config.enabled} disabled={clearApiKey} onChange={(v) => update("enabled", v)}>{t("启用云端执行", "Enable cloud execution")}</Checkbox>
              <div className="admin-field-grid mt-5">
                <AdminField label={t("Railway 环境 ID", "Railway environment ID")} value={config.environmentId} required={config.enabled} placeholder="00000000-0000-0000-0000-000000000000" hint={t("填写用于创建沙盒的 Railway 项目环境 ID。", "Enter the Railway project environment ID where sandboxes will be created.")} onChange={(e) => update("environmentId", e.target.value)} />
                <AdminField
                  label="Railway API Token" type="password" autoComplete="new-password" value={apiKey} disabled={clearApiKey}
                  placeholder={config.hasApiKey ? t("已保存密钥", "Token saved") : t("填写 Railway API Token", "Enter a Railway API token")}
                  hint={config.hasApiKey ? t("密钥加密保存在服务器。留空保留现有密钥。", "The token is encrypted on the server. Leave blank to keep it.") : t("使用有权限访问该环境的 Railway API Token。", "Use a Railway API token with access to this environment.")}
                  onChange={(e) => { changed(); setApiKey(e.target.value); }}
                />
              </div>
              {config.hasApiKey && (
                <Checkbox checked={clearApiKey} onChange={(v) => { changed(); setClearApiKey(v); if (v) { setApiKey(""); setConfig((c) => ({ ...c, enabled: false })); } }}>{t("保存时删除密钥并停用沙盒", "Delete the key and disable the sandbox on save")}</Checkbox>
              )}
            </section>
            <section className="border-t border-[var(--border-color)] py-[26px]">
              <AdminSubheader title={t("运行资源", "Runtime resources")} description={t("为每个沙盒设置计算资源和单次命令执行时限。", "Set computing resources for each sandbox and a time limit for each command.")} />
              <div className="admin-field-grid three">
                <AdminField label={t("CPU（vCPU）", "CPU (vCPU)")} type="number" min="0.5" max="4" step="0.5" value={config.cpu} required onChange={(e) => update("cpu", numVal(e.target.value))} />
                <AdminField label={t("内存（GB）", "Memory (GB)")} type="number" min="0.5" max="8" step="0.5" value={config.memoryGB} required onChange={(e) => update("memoryGB", numVal(e.target.value))} />
                <AdminField label={t("单次执行时限（秒）", "Execution time limit (seconds)")} type="number" min="10" max="300" step="1" value={config.timeoutSeconds} required onChange={(e) => update("timeoutSeconds", numVal(e.target.value))} hint={t("可设置为 10 至 300 秒。", "Choose between 10 and 300 seconds.")} />
              </div>
              <AdminField label={t("初始化命令（可选）", "Setup command (optional)")} hint={t("在准备环境时运行，用于安装额外依赖。Python 和常用数据、文档处理库已预装。", "Runs while preparing the environment to install extra dependencies. Python and common data and document libraries are preinstalled.")}>
                <textarea className="w-full resize-y rounded-lg border border-[var(--border-color)] bg-[var(--bg-primary)] px-3 py-2.5 text-sm text-[var(--text-primary)] focus:outline focus:outline-2 focus:outline-offset-1 focus:outline-[var(--primary-ring)]" rows={4} maxLength={8000} value={config.setupCommand} onChange={(e) => update("setupCommand", e.target.value)} spellCheck={false} />
              </AdminField>
            </section>
            <div className="flex flex-wrap items-center gap-3 py-[18px] md:gap-4">
              <button type="submit" className="admin-button primary">{busy === "save" ? t("正在保存…", "Saving…") : t("保存沙盒设置", "Save sandbox settings")}</button>
              <button type="button" className="admin-button" disabled={dirty || !config.enabled || !config.hasApiKey} onClick={testSandbox}>{busy === "test" ? t("正在运行测试…", "Running test…") : t("测试 Python 执行", "Test Python execution")}</button>
              {dirty && <span className="text-xs text-zinc-500">{t("保存设置后可运行测试。", "Save your settings before running the test.")}</span>}
            </div>
          </fieldset>
          {testOutput && <pre className="overflow-x-auto rounded-xl bg-zinc-100 p-4 text-sm" aria-label={t("Python 测试结果", "Python test output")}>{testOutput}</pre>}
        </form>
      )}
    </>
  );
}
