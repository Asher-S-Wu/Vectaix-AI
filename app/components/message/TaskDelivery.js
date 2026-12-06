"use client";
import { useEffect, useState } from "react";
import Image from "next/image";
import { Check, Circle, Download, FileText, LoaderCircle, OctagonX } from "lucide-react";
import { useI18n } from "@/lib/client/i18n";
import { apiJson } from "@/lib/client/apiClient";

const ACTIVE = new Set(["queued", "running", "waiting_media", "waiting_approval"]);
const REVIEW_LABELS = {
  url: ["网址", "URL"], title: ["标题", "Title"], text: ["文字内容", "Text"], content: ["内容", "Content"],
  message: ["消息", "Message"], body: ["正文", "Body"], subject: ["主题", "Subject"], name: ["名称", "Name"],
  path: ["文件路径", "File path"], destination: ["目标位置", "Destination"], to: ["收件人", "Recipient"],
  email: ["邮箱", "Email"], recipient: ["收件人", "Recipient"], recipients: ["收件人", "Recipient"],
  cc: ["抄送", "Cc"], bcc: ["密送", "Bcc"], fileId: ["文件编号", "File ID"], tabId: ["页面编号", "Tab ID"],
  element: ["页面元素编号", "Element ID"], action: ["操作", "Action"], reviewPage: ["待操作网页", "Page to review"],
  target: ["操作对象", "Target"], fields: ["网页表单内容", "Form fields"], label: ["名称", "Name"],
  placeholder: ["输入提示", "Placeholder"], type: ["类型", "Type"], value: ["填写内容", "Value"],
  checked: ["是否选中", "Checked"], href: ["链接地址", "Link URL"],
};
const BROWSER_ACTIONS = {
  navigate: ["打开网页", "Open a web page"], new_tab: ["打开新页面", "Open a new tab"],
  click: ["点击网页内容", "Click a page element"], fill: ["填写网页内容", "Fill in a form"],
  upload: ["上传文件到网页", "Upload a file to the page"], download: ["从网页下载文件", "Download a file from the page"],
};
const STATUS_LABELS = {
  queued: ["正在排队", "Queued"], running: ["正在处理", "Working"], waiting_media: ["正在生成素材", "Generating media"],
  waiting_approval: ["等待你的确认", "Waiting for your approval"], completed: ["已完成", "Completed"],
  failed: ["执行失败", "Failed"], stopped: ["已停止", "Stopped"], interrupted: ["执行已中断", "Interrupted"],
};

function ReviewValue({ value }) {
  const { t } = useI18n();
  if (value === null) return <span className="text-slate-400">{t("未填写", "Not provided")}</span>;
  if (typeof value === "boolean") return <span>{value ? t("是", "Yes") : t("否", "No")}</span>;
  if (Array.isArray(value)) return <ol className="list-decimal space-y-2 pl-4">{value.map((v, i) => <li key={i}><ReviewValue value={v} /></li>)}</ol>;
  if (typeof value === "object") {
    return (
      <dl className="space-y-2">
        {Object.entries(value).map(([k, v]) => <div key={k}><dt className="text-slate-500">{REVIEW_LABELS[k] ? t(...REVIEW_LABELS[k]) : k}</dt><dd className="mt-0.5 whitespace-pre-wrap break-words"><ReviewValue value={v} /></dd></div>)}
      </dl>
    );
  }
  return <span>{String(value)}</span>;
}

function TaskApprovals({ taskId }) {
  const { t, formatNumber, localizeMessage } = useI18n();
  const [items, setItems] = useState([]), [loadError, setLoadError] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(""), [rev, setRev] = useState(0);
  useEffect(() => {
    if (!taskId) return;
    const c = new AbortController(); let timer;
    const load = async () => {
      try { const d = await apiJson(`/api/tasks/${taskId}/approvals`, { signal: c.signal }); if (!c.signal.aborted) { setItems(d.approvals); setLoadError(""); timer = setTimeout(load, 1500); } }
      catch (e) { if (!c.signal.aborted) setLoadError(e.message); }
    };
    void load();
    return () => { c.abort(); clearTimeout(timer); };
  }, [taskId, rev]);
  const decide = async (id, decision) => {
    if (busy) return;
    setBusy(id); setError("");
    try { const d = await apiJson(`/api/tasks/${taskId}/approvals/${id}`, { method: "POST", body: { decision } }); setItems((prev) => prev.map((x) => (x._id === id ? d.approval : x))); }
    catch (e) { setError(e.message); } finally { setBusy(""); }
  };
  const pending = items.filter((x) => x.status === "pending");
  if (!pending.length && !error && !loadError) return null;

  return (
    <div className="my-3 space-y-3">
      {loadError && <div className="space-y-2"><p role="alert" className="text-sm text-red-500">{localizeMessage(loadError)}</p><button type="button" className="rounded-lg border border-zinc-300 px-3 py-2 text-sm hover:bg-zinc-50" onClick={() => setRev((v) => v + 1)}>{t("重新加载确认请求", "Reload approval request")}</button></div>}
      {error && <p role="alert" className="text-sm text-red-500">{localizeMessage(error)}</p>}
      {pending.map((item) => {
        const args = item.arguments, isBrowser = item.tool === "浏览器操作", isWrite = item.tool.startsWith("写回 ") && args.action === "write";
        const actionLabel = BROWSER_ACTIONS[args.action] ? t(...BROWSER_ACTIONS[args.action]) : undefined;
        const details = Object.fromEntries(Object.entries(args).filter(([k]) => k !== "reviewFile").map(([k, v]) => [k, k === "action" && isBrowser ? actionLabel : k === "action" && isWrite ? t("上传文件并覆盖目标位置的同名文件", "Upload the file and replace any file with the same name at the destination") : v]));
        return (
          <div key={item._id} className="rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800">
            <p className="text-sm font-medium">{t("需要你确认：{tool}", "Approval needed: {tool}", { tool: localizeMessage(item.tool) })}</p>
            <p className="mt-1 text-xs text-slate-500">{t("请在请求发起后 5 分钟内确认，本次授权仅执行一次。", "Respond within 5 minutes of the request. Approval applies to this action once.")}</p>
            <div className="mt-3 space-y-3 text-sm">
              <p>{isBrowser ? t("即将执行：{action}。请核对网址、操作对象和填写内容。", "Action: {action}. Review the URL, target, and form contents before approving.", { action: actionLabel }) : isWrite ? t("允许后将上传下方文件到指定路径，并覆盖同名文件。", "Approval will upload the file below to the specified path and replace any file with the same name.") : t("允许后将向“{tool}”提交以下内容并执行操作。", "Approval will submit the following content to “{tool}” and run the action.", { tool: localizeMessage(item.tool) })}</p>
              {args.reviewFile && <a href={args.reviewFile.url} className="inline-block text-primary underline" download={args.reviewFile.name}>{t("查看待提交文件：{name}（{size} KB）", "Review file: {name} ({size} KB)", { name: args.reviewFile.name, size: formatNumber(Math.ceil(args.reviewFile.size / 1024)) })}</a>}
              <div className="max-h-72 overflow-auto rounded-lg bg-white/60 p-3 text-xs"><ReviewValue value={details} /></div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" disabled={Boolean(busy) || Boolean(loadError)} onClick={() => decide(item._id, "approved")} className="btn-primary rounded-lg px-4 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50">{busy === item._id ? t("处理中…", "Working…") : t("允许这一次", "Allow once")}</button>
              <button type="button" disabled={Boolean(busy) || Boolean(loadError)} onClick={() => decide(item._id, "rejected")} className="rounded-lg border border-zinc-300 bg-white px-4 py-2 text-sm hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-50">{t("拒绝", "Decline")}</button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function TaskDelivery({ message, task }) {
  const { t, formatNumber, localizeMessage } = useI18n();
  const status = task?.status || message.taskStatus, active = ACTIVE.has(status);
  const artifacts = task?.artifacts || message.artifacts || [], plan = task?.plan || message.plan || [];
  return (
    <div className="mt-2 w-full max-w-2xl space-y-2">
      <div role="status" className={`flex flex-wrap items-center gap-2 text-xs ${status === "completed" ? "text-primary" : ["failed", "interrupted"].includes(status) ? "text-red-500" : "text-zinc-500"}`}>
        {active ? <LoaderCircle size={13} className="animate-spin motion-reduce:animate-none" /> : status === "completed" ? <Check size={13} /> : <OctagonX size={13} />}
        <span>{task?.stopRequested && active ? t("正在停止", "Stopping") : STATUS_LABELS[status] ? t(...STATUS_LABELS[status]) : undefined}</span>
      </div>
      {plan.length > 0 && (
        <details className="task-plan" open={active}>
          <summary>{t("执行计划：已完成 {done}/{total}", "Plan: {done} of {total} done", { done: formatNumber(plan.filter((s) => s.status === "completed").length), total: formatNumber(plan.length) })}</summary>
          <ol>{plan.map((s) => <li key={s.id} data-status={s.status}>{s.status === "completed" ? <Check size={14} className="shrink-0" /> : s.status === "in_progress" ? <LoaderCircle size={14} className="shrink-0 animate-spin motion-reduce:animate-none" /> : <Circle size={13} className="shrink-0" />}<span>{s.title}</span></li>)}</ol>
        </details>
      )}
      {status === "waiting_approval" && <TaskApprovals taskId={String(message.taskId)} />}
      {task?.error && <p className="text-sm text-red-500">{localizeMessage(task.error)}</p>}
      {["failed", "interrupted", "stopped"].includes(status) && <p className="text-xs text-zinc-500">{t("可以继续发送消息，或点击下方“重新生成”重试。", "Send another message or select Regenerate below to try again.")}</p>}
      {artifacts.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {artifacts.map((file) => (
            <div key={file.fileId} className="overflow-hidden rounded-xl border border-zinc-200 bg-white dark:border-zinc-700">
              {file.mimeType?.startsWith("image/") && <a href={file.url} target="_blank" rel="noreferrer" className="block bg-zinc-100"><Image src={file.url} alt={file.name} width={600} height={450} unoptimized className="aspect-[4/3] h-auto w-full object-contain" /></a>}
              {file.mimeType?.startsWith("audio/") && <audio src={file.url} controls preload="metadata" className="w-full" />}
              {file.mimeType?.startsWith("video/") && <video src={file.url} controls preload="metadata" className="w-full" />}
              <a href={`/api/files/${file.fileId}?download=1`} aria-label={t("下载 {name}", "Download {name}", { name: file.name || file.originalName })} className="flex min-w-0 items-center gap-3 p-3 transition-colors hover:bg-primary/5 [&:not(:first-child)]:border-t [&:not(:first-child)]:border-zinc-200 dark:[&:not(:first-child)]:border-zinc-700">
                <FileText size={20} className="shrink-0 text-primary" />
                <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{file.name || file.originalName}</div><div className="mt-0.5 text-xs text-zinc-500">{(file.extension || file.category || "").toUpperCase()}</div></div>
                <Download size={16} className="shrink-0 text-zinc-500" />
              </a>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
