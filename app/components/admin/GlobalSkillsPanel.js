"use client";
import { useEffect, useState } from "react";
import { BookOpen, Download, RefreshCw, Trash2 } from "lucide-react";
import { useI18n } from "@/lib/client/i18n";
import { AdminField, AdminHeader, AdminNotice, AdminSubheader, adminRequest } from "./AdminUI";
import { Checkbox } from "../settings/SettingsUI";

export default function GlobalSkillsPanel() {
  const { t, formatNumber } = useI18n();
  const [skills, setSkills] = useState(null), [source, setSource] = useState(""), [skill, setSkill] = useState("");
  const [busy, setBusy] = useState(""), [error, setError] = useState(""), [notice, setNotice] = useState(""), [output, setOutput] = useState(""), [deleting, setDeleting] = useState(null);
  useEffect(() => {
    let active = true;
    adminRequest("/api/admin/skills").then((d) => { if (active) setSkills(d.skills); }).catch((e) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);
  const run = async (name, action) => {
    setBusy(name); setError(""); setNotice(""); setOutput("");
    try {
      const r = await action();
      if (r.output) setOutput(r.output);
      setSkills((await adminRequest("/api/admin/skills")).skills);
      setNotice(["全局技能已更新，Vectaix AI 会在新任务中按需使用。", "Global skills updated. Vectaix AI will use them as needed in new tasks."]);
    } catch (e) { setError(e.message); } finally { setBusy(""); setDeleting(null); }
  };
  const installSkill = (e) => {
    e.preventDefault();
    run("install", () => adminRequest("/api/admin/skills", { method: "POST", body: { source, ...(skill.trim() ? { skill: skill.trim() } : {}) } }));
  };
  return (
    <>
      <AdminHeader title={t("全局技能", "Global skills")} description={t("由管理员通过 Skills CLI 安装与维护。启用的技能对所有用户生效。", "Admins install and manage skills with Skills CLI. Enabled skills are available to all users.")} />
      <AdminNotice error={error} notice={notice} />
      <form className="border-t border-[var(--border-color)] py-[26px]" onSubmit={installSkill}>
        <fieldset disabled={Boolean(busy)} className="min-w-0">
          <AdminSubheader title={t("安装技能", "Install skills")} description={t("输入公开 GitHub 仓库，安装其中的工作方法与参考资料。", "Enter a public GitHub repository to install its workflows and reference material.")} />
          <div className="admin-field-grid">
            <AdminField label={t("GitHub 来源", "GitHub repository")} value={source} onChange={(e) => setSource(e.target.value)} placeholder="owner/repository" required />
            <AdminField label={t("技能名称（选填）", "Skill name (optional)")} value={skill} onChange={(e) => setSkill(e.target.value)} placeholder={t("留空安装仓库中的全部技能", "Leave blank to install all skills in the repository")} />
          </div>
          <button type="submit" className="admin-button primary" disabled={Boolean(busy)}><Download size={16} />{busy === "install" ? t("Skills CLI 正在安装…", "Installing with Skills CLI…") : t("安装技能", "Install skills")}</button>
        </fieldset>
      </form>
      <section className="border-t border-[var(--border-color)] py-[26px]">
        <AdminSubheader
          title={t("全局技能库", "Global skills")}
          suffix={skills && <span className="ml-2 text-sm font-normal text-zinc-500">{t("{count} 个", skills.length === 1 ? "{count} skill" : "{count} skills", { count: formatNumber(skills.length) })}</span>}
          description={t("Vectaix AI 按任务需要读取已启用的技能。", "Vectaix AI reads enabled skills when a task calls for them.")}
        />
        {skills === null ? (
          <p className="py-6 text-sm text-zinc-500">{error ? t("技能列表加载失败，请刷新重试。", "The skill list failed to load. Refresh to try again.") : t("正在读取技能库…", "Loading skills…")}</p>
        ) : skills.length === 0 ? (
          <div className="flex flex-col items-center px-5 py-9 text-center text-[var(--text-muted)]">
            <BookOpen size={28} />
            <h3 className="mt-4 text-[15px] text-[var(--text-primary)]">{t("添加第一个技能", "Add your first skill")}</h3>
            <p className="mt-2 text-[13px] leading-[1.9]">{t("在上方安装技能，让 Vectaix AI 学会你希望统一使用的工作流程。", "Install a skill above to give Vectaix AI a shared workflow.")}</p>
          </div>
        ) : (
          <div>
            {skills.map((item) => (
              <article key={item._id} className="flex flex-wrap items-start gap-[18px] border-b border-[var(--border-light)] py-5">
                <div className="min-w-0 basis-full flex-1 md:basis-auto">
                  <h3 className="break-words text-[15px] font-semibold">{item.name}</h3>
                  <p className="mt-2 text-[13px] leading-[1.8] text-[var(--text-muted)]">{item.description}</p>
                  <span className="mt-2 block break-all text-xs text-zinc-400">{item.source?.url}</span>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-3">
                  <Checkbox className="items-center gap-2 text-xs" checked={item.enabled} disabled={Boolean(busy)} onChange={(enabled) => run(item._id, () => adminRequest(`/api/admin/skills/${item._id}`, { method: "PATCH", body: { enabled } }))}>{item.enabled ? t("已启用", "Enabled") : t("已停用", "Disabled")}</Checkbox>
                  <button
                    type="button" disabled={Boolean(busy)} title={t("更新 {name}", "Update {name}", { name: item.name })} aria-label={t("更新 {name}", "Update {name}", { name: item.name })}
                    onClick={() => run(item._id, () => adminRequest(`/api/admin/skills/${item._id}/update`, { method: "POST" }))}
                    className="rounded-[7px] p-2 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
                  ><RefreshCw size={16} className={busy === item._id ? "animate-spin motion-reduce:animate-none" : ""} /></button>
                  <button type="button" className="rounded-[7px] p-2 text-red-500 transition-colors hover:bg-[var(--bg-tertiary)] disabled:cursor-not-allowed disabled:opacity-50" title={t("删除 {name}", "Delete {name}", { name: item.name })} aria-label={t("删除 {name}", "Delete {name}", { name: item.name })} disabled={Boolean(busy)} onClick={() => setDeleting(item._id)}><Trash2 size={16} /></button>
                </div>
                {deleting === item._id && (
                  <div className="flex w-full flex-wrap items-center gap-3 border-t border-zinc-200 pt-3 text-sm dark:border-zinc-700">
                    <span>{t("从全平台删除「{name}」？", "Delete “{name}” for all users?", { name: item.name })}</span>
                    <button type="button" className="admin-button" disabled={Boolean(busy)} onClick={() => setDeleting(null)}>{t("取消", "Cancel")}</button>
                    <button type="button" className="admin-button border-red-200 text-red-600 hover:border-red-400 dark:border-red-900 dark:text-red-300" disabled={Boolean(busy)} onClick={() => run(item._id, () => adminRequest(`/api/admin/skills/${item._id}`, { method: "DELETE" }))}>{busy === item._id ? t("正在删除…", "Deleting…") : t("确认删除", "Delete")}</button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
      {output && (
        <details className="border-t border-[var(--border-color)] py-[26px]">
          <summary className="cursor-pointer text-sm text-zinc-500">{t("查看 Skills CLI 执行记录", "View Skills CLI output")}</summary>
          <pre className="mt-4 max-h-72 overflow-auto whitespace-pre-wrap break-words text-xs leading-6">{output}</pre>
        </details>
      )}
    </>
  );
}
