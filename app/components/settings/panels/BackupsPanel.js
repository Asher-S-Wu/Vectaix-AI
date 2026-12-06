"use client";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/client/i18n";
import Select from "@/app/components/common/Select";
import ConfirmModal from "@/app/components/modals/ConfirmModal";
import { apiJson, apiRequest } from "@/lib/client/apiClient";
import { Section, Field, FileInput, Checkbox, Action, ErrorNotice, inputClass } from "../SettingsUI";

export default function BackupsPanel() {
  const { t, formatDate, formatNumber, localizeMessage, locale } = useI18n();
  const labels = { conversations: t("对话", "Chats"), projects: t("项目", "Projects"), files: t("文件", "Files"), settings: t("个人设置", "Personal settings") };
  const weekdays = [t("星期日", "Sunday"), t("星期一", "Monday"), t("星期二", "Tuesday"), t("星期三", "Wednesday"), t("星期四", "Thursday"), t("星期五", "Friday"), t("星期六", "Saturday")];
  const jobStatuses = { running: t("进行中", "In progress"), completed: t("已完成", "Completed"), failed: t("失败", "Failed") };
  const sep = locale === "zh" ? "、" : ", ";

  const [form, setForm] = useState({ selection: Object.keys(labels), password: "", connectionId: "", destinationPath: "", frequency: "daily", time: "02:00", weekday: 0 });
  const [restore, setRestore] = useState({ upload: null, password: "", preview: null, applySettings: false });
  const [data, setData] = useState({ jobs: [], schedules: [], connections: [] });
  const [busy, setBusy] = useState(""), [error, setError] = useState(""), [notice, setNotice] = useState(null), [confirm, setConfirm] = useState(null);

  const loadHistory = async () => {
    const [h, p] = await Promise.all([apiJson("/api/backups"), apiJson("/api/backups/schedules")]);
    setData((c) => ({ ...c, jobs: h.jobs, schedules: p.schedules }));
  };
  useEffect(() => {
    let alive = true;
    Promise.all([apiJson("/api/backups"), apiJson("/api/backups/schedules"), apiJson("/api/connections")])
      .then(([h, p, c]) => { if (alive) setData({ jobs: h.jobs, schedules: p.schedules, connections: c.connections.filter((x) => x.kind !== "mcp" && x.enabled) }); })
      .catch((e) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, []);

  const act = async (area, fn) => { setBusy(area); setError(""); setNotice(null); try { await fn(); } catch (e) { setError(e.message); } finally { setBusy(""); } };
  const status = (area) => (notice?.area === area ? <p role="status" className="text-sm text-primary">{t(...notice.message)}</p> : null);
  const missingDest = Boolean(form.connectionId) && !form.destinationPath.trim();
  const cfg = () => ({ selection: form.selection, password: form.password, ...(form.connectionId && { destination: { connectionId: form.connectionId, path: form.destinationPath.trim() } }) });
  const restoreForm = () => { const b = new FormData(); b.append("file", restore.upload); b.append("password", restore.password); return b; };
  const time24 = (h, m) => `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;

  const createBackup = () => act("backup", async () => {
    await apiJson("/api/backups", { method: "POST", body: cfg() }); await loadHistory();
    setNotice({ area: "backup", message: ["加密备份已生成，可以在备份记录中下载。", "Encrypted backup created. Download it from your backup history."] });
  });
  const createSchedule = () => act("schedule", async () => {
    const [hour, minute] = form.time.split(":").map(Number);
    await apiJson("/api/backups/schedules", { method: "POST", body: { ...cfg(), frequency: form.frequency, hour, minute, weekday: form.weekday } });
    await loadHistory(); setNotice({ area: "schedule", message: ["定时备份已保存。", "Backup schedule saved."] });
  });
  const runRestore = () => act("restore", async () => {
    const b = restoreForm(); b.append("digest", restore.preview.digest); b.append("applySettings", String(restore.applySettings));
    await apiRequest("/api/backups/restore", { method: "POST", body: b });
    setRestore((c) => ({ ...c, preview: null })); await loadHistory();
    setNotice({ area: "restore", message: ["恢复完成，原有内容已保留。", "Restore complete. Your existing content has been kept."] });
  });
  const deleteConfirmed = async () => {
    const target = confirm;
    await act("delete", async () => { await apiJson(target.kind === "job" ? `/api/backups/${target.id}` : `/api/backups/schedules/${target.id}`, { method: "DELETE" }); await loadHistory(); });
    setConfirm(null);
  };

  return (
    <fieldset disabled={Boolean(busy)} className="min-w-0 space-y-5">
      <ErrorNotice error={error} />
      <Section title={t("立即备份", "Back up now")} description={t("备份使用你设置的密码加密。请妥善保管密码，遗失后无法恢复。", "Backups are encrypted with your password. Keep it safe: you need it to restore a backup.")}>
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium">{t("备份内容", "What to back up")}</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-3">
            {Object.entries(labels).map(([k, label]) => <Checkbox key={k} checked={form.selection.includes(k)} onChange={(on) => setForm((c) => ({ ...c, selection: on ? [...c.selection, k] : c.selection.filter((v) => v !== k) }))}>{label}</Checkbox>)}
          </div>
          <p className="max-w-prose text-xs leading-5 text-zinc-500">{t("不包含登录状态、服务密钥、网页操作状态、连接密码和权限授权。头像需要同时勾选文件；配音偏好会保存，但不会重建服务商的自定义音色。", "Backups exclude sign-in sessions, service keys, browser sessions, connection passwords, and permissions. Include files to back up avatars. Voice preferences are saved; custom voices hosted by the provider must be set up separately.")}</p>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("备份密码", "Backup password")} hint={t("至少 10 个字符。", "At least 10 characters.")} type="password" autoComplete="new-password" minLength={10} maxLength={200} value={form.password} onChange={(e) => setForm((c) => ({ ...c, password: e.target.value }))} />
          <Field label={t("保存位置", "Save to")}><Select className={inputClass} ariaLabel={t("备份保存位置", "Backup location")} value={form.connectionId} onChange={(connectionId) => setForm((c) => ({ ...c, connectionId }))} options={[{ id: "", label: t("保存在此账户，可手动下载", "Save to this account for download") }, ...data.connections.map((x) => ({ id: x.id, label: x.name }))]} /></Field>
        </div>
        {form.connectionId && <Field label={t("远端文件夹", "Remote folder")} placeholder={t("例如 backups", "For example, backups")} value={form.destinationPath} onChange={(e) => setForm((c) => ({ ...c, destinationPath: e.target.value }))} />}
        <div className="flex flex-wrap items-center gap-3"><Action primary disabled={Boolean(busy) || !form.selection.length || form.password.length < 10 || missingDest} onClick={createBackup}>{busy === "backup" ? t("正在备份…", "Backing up…") : t("立即备份", "Back up now")}</Action>{status("backup")}</div>
      </Section>
      <Section title={t("定时备份", "Scheduled backups")} description={t("按上方选择的内容、密码和保存位置备份，时间为北京时间。", "Uses the content, password, and location selected above. Times are in Beijing time (UTC+8).")}>
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t("备份周期", "Frequency")}><Select className={`${inputClass} sm:w-36`} value={form.frequency} onChange={(frequency) => setForm((c) => ({ ...c, frequency }))} options={[{ id: "daily", label: t("每天", "Daily") }, { id: "weekly", label: t("每周", "Weekly") }]} /></Field>
          {form.frequency === "weekly" && <Field label={t("星期", "Day")}><Select className={`${inputClass} sm:w-36`} value={form.weekday} onChange={(v) => setForm((c) => ({ ...c, weekday: Number(v) }))} options={weekdays.map((label, id) => ({ id, label }))} /></Field>}
          <Field label={t("时间", "Time")}><input className={`${inputClass} sm:w-36`} type="time" value={form.time} onChange={(e) => setForm((c) => ({ ...c, time: e.target.value }))} /></Field>
          <Action disabled={Boolean(busy) || form.password.length < 10 || !form.selection.length || missingDest || !form.time} onClick={createSchedule}>{t("添加定时备份", "Add schedule")}</Action>
        </div>
        {status("schedule")}
        {form.password.length < 10 && <p className="text-xs text-zinc-500">{t("先在上方填写备份密码，才能添加定时备份。", "Enter a backup password above before adding a schedule.")}</p>}
        {data.schedules.length > 0 && (
          <ul className="divide-y divide-zinc-100 border-t border-zinc-100">
            {data.schedules.map((s) => (
              <li key={s._id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{s.frequency === "daily" ? t("每天 {time}", "Daily at {time}", { time: time24(s.hour, s.minute) }) : t("每{day} {time}", "Every {day} at {time}", { day: weekdays[s.weekday], time: time24(s.hour, s.minute) })}</p>
                  <p className="mt-1 text-xs text-zinc-500">{t("下次：{date}；内容：{items}", "Next: {date}. Includes {items}.", { date: formatDate(s.nextRunAt, { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Shanghai" }), items: s.selection.map((x) => labels[x]).join(sep) })}</p>
                  {s.lastError && <p className="mt-1 text-xs text-red-500">{localizeMessage(s.lastError)}</p>}
                </div>
                <Checkbox checked={s.enabled} onChange={(enabled) => act("schedules", async () => { await apiJson(`/api/backups/schedules/${s._id}`, { method: "PATCH", body: { enabled } }); await loadHistory(); })}>{t("启用", "Enabled")}</Checkbox>
                <Action danger onClick={() => setConfirm({ kind: "schedule", id: s._id })}>{t("删除", "Delete")}</Action>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title={t("从备份恢复", "Restore from backup")} description={t("恢复的内容会作为新副本加入，原有内容保留不变。", "Restored items are added as new copies. Your existing content stays as it is.")}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("加密备份文件", "Encrypted backup file")}><FileInput className={inputClass} type="file" accept=".vxb" onChange={(e) => setRestore((c) => ({ ...c, upload: e.target.files[0] || null, preview: null, applySettings: false }))} /></Field>
          <Field label={t("此备份的密码", "Password for this backup")} type="password" autoComplete="off" value={restore.password} onChange={(e) => setRestore((c) => ({ ...c, password: e.target.value, preview: null }))} />
        </div>
        <Action disabled={Boolean(busy) || !restore.upload || restore.password.length < 10} onClick={() => act("inspect", async () => { const preview = await apiRequest("/api/backups/inspect", { method: "POST", body: restoreForm() }); setRestore((c) => ({ ...c, preview })); })}>{busy === "inspect" ? t("正在检查…", "Inspecting…") : t("检查备份内容", "Inspect backup")}</Action>
        {restore.preview && (
          <div className="space-y-3 rounded-xl bg-zinc-50 p-4">
            <p className="text-sm">{t("备份时间：{date}", "Created: {date}", { date: formatDate(restore.preview.createdAt, { dateStyle: "medium", timeStyle: "short" }) })}</p>
            <p className="text-sm">{Object.entries(restore.preview.counts).filter(([, n]) => n).map(([k, n]) => t("{label} {count} 项", "{count} {label}", { label: labels[k], count: formatNumber(n) })).join(sep)}</p>
            <p className="text-xs text-zinc-500">{localizeMessage(restore.preview.restoreMode)}</p>
            {restore.preview.includesSettings && <Checkbox checked={restore.applySettings} onChange={(applySettings) => setRestore((c) => ({ ...c, applySettings }))}>{t("应用备份中的个人设置", "Apply personal settings from the backup")}</Checkbox>}
            <Action primary onClick={runRestore}>{busy === "restore" ? t("正在恢复…", "Restoring…") : t("恢复为新副本", "Restore as a new copy")}</Action>
          </div>
        )}
        {status("restore")}
      </Section>
      <Section title={t("备份与恢复记录", "Backup and restore history")}>
        <Action onClick={() => act("history", loadHistory)}>{busy === "history" ? t("正在刷新…", "Refreshing…") : t("刷新记录", "Refresh history")}</Action>
        {!data.jobs.length ? <p className="text-sm text-zinc-500">{t("还没有备份记录。", "No backups yet.")}</p> : (
          <ul className="divide-y divide-zinc-100 border-t border-zinc-100">
            {data.jobs.map((job) => (
              <li key={job._id} className="py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="min-w-0 flex-1 text-sm">{job.type === "restore" ? t("恢复", "Restore") : t("备份", "Backup")}<span className="ml-2 text-zinc-500">{formatDate(job.createdAt, { dateStyle: "medium", timeStyle: "short" })}</span><span className={`mt-1 block text-xs ${job.status === "failed" ? "text-red-500" : "text-zinc-500"}`}>{jobStatuses[job.status]}</span></p>
                  {job.type === "backup" && job.status === "completed" && <a className="inline-flex min-h-10 items-center rounded-xl border border-zinc-200 px-4 text-sm font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700" href={`/api/backups/${job._id}/download`}>{t("下载", "Download")}</a>}
                  <Action danger disabled={Boolean(busy) || job.status === "running"} onClick={() => setConfirm({ kind: "job", id: job._id })}>{t("删除记录", "Delete record")}</Action>
                </div>
                {job.error && <p className="mt-2 text-xs text-red-500">{localizeMessage(job.error)}</p>}
              </li>
            ))}
          </ul>
        )}
      </Section>
      <ConfirmModal open={Boolean(confirm)} onClose={() => setConfirm(null)} onConfirm={deleteConfirmed} danger confirmText={t("删除", "Delete")} title={confirm?.kind === "job" ? t("删除备份记录", "Delete backup record") : t("删除定时备份", "Delete schedule")} message={confirm?.kind === "job" ? t("删除这条记录及对应的备份文件？此操作无法撤销。", "Delete this record and its backup file? This action is permanent.") : t("删除这个定时备份？已生成的备份会保留。", "Delete this schedule? Backups already created are kept.")} />
    </fieldset>
  );
}
