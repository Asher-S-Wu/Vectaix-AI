"use client";
import { useEffect, useId, useRef, useState } from "react";
import Image from "next/image";
import { Download, FileText, Trash2, Upload, X, ExternalLink } from "lucide-react";
import { useI18n } from "@/lib/client/i18n";
import { apiJson, apiRequest } from "@/lib/client/apiClient";
import { toFileDownloadUrl } from "@/lib/shared/fileUrls";
import { buttonClass } from "./ChatSettingsDialog";

const ACCEPT = ".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.csv,.txt,.md,.jpg,.jpeg,.png,.gif,.webp,.mp3,.wav,.m4a,.aac,.ogg,.weba,.mp4,.mov,.webm,.m4v";

export default function ChatResourcesPanel(props) {
  return props.open ? <ResourcesContent key={`${props.conversationId}:${props.projectId}`} {...props} /> : null;
}

function ResourcesContent({ onClose, conversationId, projectId, tasks = [], messages = [] }) {
  const { t, formatNumber, formatSize, localizeMessage } = useI18n();
  const panelId = useId(), uploadRef = useRef(null), scopeRef = useRef("conversation");
  const [tab, setTab] = useState("files"), [files, setFiles] = useState([]), [projectFiles, setProjectFiles] = useState([]);
  const [loading, setLoading] = useState(true), [loadError, setLoadError] = useState(""), [rev, setRev] = useState(0);
  const [busy, setBusy] = useState(""), [error, setError] = useState(""), [deleting, setDeleting] = useState(null);
  const latestTaskId = tasks.find((tk) => tk.conversationId === conversationId)?._id;

  useEffect(() => {
    const c = new AbortController();
    Promise.all([
      conversationId ? apiJson(`/api/conversations/${conversationId}/files`, { signal: c.signal }) : null,
      projectId ? apiJson(`/api/projects/${projectId}/files`, { signal: c.signal }) : null,
    ]).then(([conv, proj]) => {
      if (c.signal.aborted) return;
      setFiles((conv?.files || []).filter((f) => f.ownerType === "conversation" && f.ownerId === conversationId));
      setProjectFiles((proj?.files || []).filter((f) => f.ownerType === "project" && f.ownerId === projectId));
      setLoadError("");
    }).catch((err) => { if (!c.signal.aborted) setLoadError(err.message); }).finally(() => { if (!c.signal.aborted) setLoading(false); });
    return () => c.abort();
  }, [conversationId, projectId, latestTaskId, rev]);
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector('[aria-modal="true"], dialog[open]') && window.innerWidth < 1024) onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const run = async (area, fn) => { setError(""); setBusy(area); try { await fn(); } catch (e) { setError(e.message); } finally { setBusy(""); } };
  const upload = (e) => {
    const file = e.target.files[0]; e.target.value = "";
    if (!file) return;
    const scope = scopeRef.current;
    void run(scope, async () => {
      const body = new FormData(); body.append("file", file);
      const res = await apiRequest(scope === "project" ? `/api/projects/${projectId}/files` : `/api/conversations/${conversationId}/files`, { method: "POST", body });
      if (scope === "project") setProjectFiles((cur) => [res.file, ...cur]);
      else setFiles((cur) => [{ ...res.file, ownerType: "conversation", ownerId: conversationId }, ...cur]);
    });
  };
  const deliveries = messages.filter((m) => m.role === "model");
  const artifacts = deliveries.flatMap((d) => d.artifacts || []), citations = deliveries.flatMap((d) => d.citations || []);

  return (
    <>
      <button type="button" tabIndex={-1} className="fixed inset-0 z-[59] bg-black/30 lg:hidden" aria-label={t("关闭资料栏", "Close files panel")} onClick={onClose} />
      <aside style={{ viewTransitionName: "resources-sidebar" }} aria-label={t("对话资料与成果", "Chat files and results")} className="fixed inset-y-0 right-0 z-[60] flex w-80 max-w-[90vw] shrink-0 flex-col border-l border-zinc-200 bg-white shadow-pop dark:border-zinc-700 lg:relative lg:z-20 lg:shadow-none">
        <div className="flex min-h-14 items-center justify-between border-b border-zinc-200 px-4 py-2"><h2 className="text-sm font-semibold">{t("资料与成果", "Files and results")}</h2><button type="button" onClick={onClose} aria-label={t("关闭资料栏", "Close files panel")} className="icon-button p-2"><X size={17} /></button></div>
        <div role="tablist" aria-label={t("资料分类", "File categories")} className="grid grid-cols-2 gap-1 p-3">
          {[["files", t("资料", "Files")], ["results", t("成果与引用", "Results and sources")]].map(([id, label]) => (
            <button key={id} id={`${panelId}-${id}`} role="tab" aria-selected={tab === id} aria-controls={`${panelId}-content`} tabIndex={tab === id ? 0 : -1} className={`rounded-lg py-2 text-sm transition-[background-color,color,box-shadow] duration-150 ${tab === id ? "nav-pill font-medium text-zinc-900" : "hover-wash text-zinc-500"}`} onClick={() => setTab(id)} onKeyDown={(e) => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
              e.preventDefault();
              const next = e.key === "Home" ? "files" : e.key === "End" ? "results" : tab === "files" ? "results" : "files";
              setTab(next); document.getElementById(`${panelId}-${next}`).focus();
            }}>{label}</button>
          ))}
        </div>
        <div key={tab} id={`${panelId}-content`} role="tabpanel" aria-labelledby={`${panelId}-${tab}`} className="module-enter fade-scrollbar flex-1 space-y-4 overflow-y-auto px-4 pb-5 text-zinc-700">
          {error && <p role="alert" className="text-sm text-red-500">{localizeMessage(error)}</p>}
          <input type="file" aria-label={t("上传资料", "Upload files")} ref={uploadRef} hidden onChange={upload} accept={ACCEPT} />
          {tab === "files" ? (
            loading ? <p role="status" className="text-sm text-zinc-500">{t("正在加载资料…", "Loading files…")}</p>
              : loadError ? <div className="space-y-3"><p role="alert" className="text-sm text-red-500">{localizeMessage(loadError)}</p><button type="button" className={buttonClass} onClick={() => { setLoading(true); setLoadError(""); setRev((v) => v + 1); }}>{t("重新加载资料", "Reload files")}</button></div>
              : <>
                {[{ scope: "conversation", title: t("当前对话", "Current chat"), id: conversationId, items: files }, { scope: "project", title: t("项目共享资料", "Shared project files"), id: projectId, items: projectFiles }].map(({ scope, title, id, items }) => (
                  <section key={scope} className="space-y-3">
                    <h3 className="pt-2 text-xs font-semibold text-zinc-500">{title}</h3>
                    {id ? <>
                      <button type="button" className={`${buttonClass} w-full`} disabled={Boolean(busy)} onClick={() => { scopeRef.current = scope; uploadRef.current.click(); }}><Upload size={15} />{busy === scope ? t("处理中…", "Working…") : t("上传文件", "Upload file")}</button>
                      {items.map((file) => (
                        <div key={file.fileId} className="rounded-xl border border-zinc-200 p-3 transition-colors hover:border-primary/40 dark:border-zinc-700">
                          <div className="flex items-center gap-2">
                            <FileText size={17} className="shrink-0 text-primary" />
                            <a href={file.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 hover:text-primary"><span className="block truncate text-sm" title={file.name}>{file.name}</span><span className="text-xs text-zinc-500">{formatSize(file.size)}</span></a>
                            {(scope === "project" || (file.ownerType === "conversation" && file.ownerId === conversationId)) && (
                              <button type="button" disabled={Boolean(busy)} aria-label={t("删除 {name}", "Delete {name}", { name: file.name })} className="rounded-lg p-2 text-zinc-500 hover:bg-red-50 hover:text-red-500" onClick={() => setDeleting(file.fileId)}><Trash2 size={15} /></button>
                            )}
                          </div>
                          {deleting === file.fileId && (
                            <div role="alert" className="mt-3 space-y-2 border-t border-zinc-100 pt-3 text-xs">
                              <p className="leading-5 text-zinc-600">{t("确认删除？使用中的共享资料须先从相关消息移除引用。", "Delete this file? Remove references to shared files from related messages first.")}</p>
                              <div className="flex gap-2">
                                <button type="button" disabled={Boolean(busy)} className="rounded-lg bg-red-600 px-3 py-1.5 font-medium text-white hover:bg-red-700 disabled:opacity-50" onClick={() => void run(scope, async () => {
                                  if (scope === "project") { await apiJson(`/api/projects/${projectId}/files/${file.fileId}`, { method: "DELETE" }); setProjectFiles((cur) => cur.filter((x) => x.fileId !== file.fileId)); }
                                  else { await apiJson(`/api/conversations/${conversationId}/files`, { method: "DELETE", body: { fileId: file.fileId } }); setFiles((cur) => cur.filter((x) => x.fileId !== file.fileId)); }
                                  setDeleting(null);
                                })}>{t("删除", "Delete")}</button>
                                <button type="button" disabled={Boolean(busy)} className="rounded-lg px-3 py-1.5 text-zinc-600 hover:bg-zinc-100" onClick={() => setDeleting(null)}>{t("取消", "Cancel")}</button>
                              </div>
                            </div>
                          )}
                        </div>
                      ))}
                      {!items.length && <p className="py-2 text-xs text-zinc-500">{t("还没有文件", "No files yet")}</p>}
                    </> : <p className="text-xs leading-relaxed text-zinc-500">{scope === "conversation" ? t("开始对话后，可在这里上传和管理资料。", "Start a chat to upload and manage its files here.") : t("将对话加入项目，即可共享项目资料。", "Move this chat to a project to share its files.")}</p>}
                  </section>
                ))}
                <p className="text-xs text-zinc-500">{t("支持文档、表格、图片、音频和视频，单个文件不超过 20 MB。", "Upload documents, spreadsheets, images, audio, and video. Maximum size: 20 MB per file.")}</p>
              </>
          ) : <>
            {!artifacts.length && <p className="py-6 text-center text-sm text-zinc-500">{t("对话中生成的文件会显示在这里。", "Files created in this chat will appear here.")}</p>}
            {artifacts.map((file, idx) => (
              <div className="overflow-hidden rounded-xl border border-zinc-200 dark:border-zinc-700" key={`${file.fileId}:${idx}`}>
                {file.mimeType?.startsWith("image/") && <Image src={file.url} alt={file.name} width={600} height={450} unoptimized className="h-auto w-full" />}
                {file.mimeType?.startsWith("video/") && <video src={file.url} controls preload="metadata" className="w-full" />}
                {file.mimeType?.startsWith("audio/") && <audio src={file.url} controls preload="metadata" className="w-full" />}
                <a href={toFileDownloadUrl(file.url)} download={file.name} className="flex items-center gap-2 p-3 text-sm hover:bg-primary/5 hover:text-primary"><Download size={15} className="shrink-0" /><span className="truncate" title={file.name}>{file.name}</span></a>
              </div>
            ))}
            {citations.length > 0 && (
              <section className="space-y-3">
                <h3 className="text-xs font-semibold text-zinc-500">{t("引用来源", "Sources")}</h3>
                {citations.map((src, idx) => <a key={`${src.url}:${idx}`} href={src.url} target="_blank" rel="noreferrer" className="flex items-start gap-2 rounded-lg text-sm text-primary hover:underline"><span className="tabular-nums">{formatNumber(idx + 1)}.</span><span className="min-w-0 flex-1 break-words">{src.title || src.url}</span><ExternalLink size={13} className="mt-1 shrink-0" /></a>)}
              </section>
            )}
          </>}
        </div>
      </aside>
    </>
  );
}
