"use client";
import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { ArrowUp, FileText, Loader2, Paperclip, Square, X } from "lucide-react";
import { useI18n } from "@/lib/client/i18n";
import { deleteTemporaryFile, uploadPrivateFile } from "@/lib/client/uploadFile";
import { getAttachmentAcceptForModel, getAttachmentCategory, getAttachmentLimits, getFileExtension, isSupportedUploadExtension, MAX_CHAT_ATTACHMENTS } from "@/lib/shared/attachments";
import { formatAttachmentMeta } from "@/lib/shared/messageAttachments";
import VoiceInput from "./VoiceInput";

const attachmentAccept = getAttachmentAcceptForModel({ supportsImages: true, supportsDocuments: true });

export default function Composer({ scopeKey, ...props }) {
  return <ComposerDraft key={scopeKey} {...props} />;
}

function ComposerDraft({ loading, isStreaming, isWaitingForAI, onSend, onStop }) {
  const { t, locale, formatNumber, localizeMessage } = useI18n();
  const [input, setInput] = useState(""), [attachments, setAttachments] = useState([]), [operation, setOperation] = useState("");
  const [voiceBusy, setVoiceBusy] = useState(false), [uploadName, setUploadName] = useState(""), [error, setError] = useState("");
  const [isFocused, setIsFocused] = useState(false), [dragging, setDragging] = useState(false);
  const textareaRef = useRef(null), fileInputRef = useRef(null), uploadControllerRef = useRef(null), opLock = useRef(false);
  const canStop = isStreaming || isWaitingForAI, busy = loading || Boolean(operation) || voiceBusy;

  useEffect(() => () => uploadControllerRef.current?.abort(), []);
  useEffect(() => {
    const update = () => {
      const vp = window.visualViewport;
      document.documentElement.style.setProperty("--app-height", isFocused ? `${Math.round(vp?.height ?? window.innerHeight)}px` : "100dvh");
      document.documentElement.style.setProperty("--app-offset-top", isFocused ? `${Math.round(vp?.offsetTop ?? 0)}px` : "0px");
    };
    update();
    const vp = window.visualViewport;
    vp?.addEventListener("resize", update); vp?.addEventListener("scroll", update); window.addEventListener("resize", update);
    return () => { vp?.removeEventListener("resize", update); vp?.removeEventListener("scroll", update); window.removeEventListener("resize", update); document.documentElement.style.removeProperty("--app-height"); document.documentElement.style.removeProperty("--app-offset-top"); };
  }, [isFocused]);
  useEffect(() => {
    const el = textareaRef.current;
    if (el) { el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight, 160)}px`; el.style.overflowY = el.scrollHeight > 160 ? "auto" : "hidden"; }
  }, [input]);

  const runOp = async (name, fn) => {
    if (loading || opLock.current) return;
    opLock.current = true; setOperation(name); setError("");
    try { await fn(); } catch (err) { if (err?.name !== "AbortError") setError(err.message); }
    finally { opLock.current = false; setOperation(""); }
  };
  const addAttachments = async (files) => {
    if (loading || opLock.current || !files.length) return;
    setError("");
    if (attachments.length + files.length > MAX_CHAT_ATTACHMENTS) { setError(t("每条消息最多添加 {count} 个附件", "Add up to {count} attachments per message", { count: formatNumber(MAX_CHAT_ATTACHMENTS) })); return; }
    for (const file of files) {
      const ext = getFileExtension(file.name), cat = getAttachmentCategory({ extension: ext, mimeType: file.type });
      if (!isSupportedUploadExtension(ext) || !["image", "document"].includes(cat)) { setError(t("请选择图片或 PDF、Word、PowerPoint、Excel、CSV、TXT、Markdown 文档", "Choose an image or a PDF, Word, PowerPoint, Excel, CSV, TXT, or Markdown file.")); return; }
      if (file.size <= 0 || file.size > getAttachmentLimits(cat).maxBytes) { setError(t("{name}：请选择有内容且大小在 20 MB 以内的文件", "{name}: Choose a non-empty file up to 20 MB", { name: file.name })); return; }
    }
    const c = new AbortController(); uploadControllerRef.current = c;
    await runOp("upload", async () => {
      try {
        for (const file of files) {
          if (c.signal.aborted) return;
          setUploadName(file.name);
          const uploaded = await uploadPrivateFile(file, { kind: "chat", signal: c.signal });
          if (!c.signal.aborted) setAttachments((cur) => [...cur, uploaded]);
        }
      } finally { uploadControllerRef.current = null; if (!c.signal.aborted) setUploadName(""); }
    });
  };
  const removeAttachment = (fileId) => runOp("remove", async () => {
    if (!await deleteTemporaryFile(fileId)) throw new Error(t("移除附件失败，请重试", "Could not remove the attachment. Please try again."));
    setAttachments((cur) => cur.filter((f) => f.fileId !== fileId));
  });
  const handleSend = () => {
    const text = input.trim();
    if (!text && !attachments.length) return;
    const sentIds = new Set(attachments.map((f) => f.fileId));
    void runOp("send", async () => {
      if (await onSend({ text, attachments }) === true) { setInput((cur) => (cur.trim() === text ? "" : cur)); setAttachments((cur) => cur.filter((f) => !sentIds.has(f.fileId))); }
    });
  };

  return (
    <div className="composer-inner relative mx-auto w-full max-w-4xl">
      <div
        data-dragging={dragging ? "true" : undefined} className="composer-shell relative rounded-[22px] px-3 pb-2.5 pt-3"
        onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); e.dataTransfer.dropEffect = busy ? "none" : "copy"; if (!busy) setDragging(true); } }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); }}
        onDrop={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragging(false); if (!busy) void addAttachments(Array.from(e.dataTransfer.files)); } }}
      >
        {attachments.length > 0 && (
          <ul aria-label={t("待发送附件", "Attachments to send")} className="flex gap-2 overflow-x-auto pb-2">
            {attachments.map((file) => (
              <li key={file.fileId} className="pop-in flex w-52 shrink-0 items-center gap-2 rounded-xl border border-zinc-200 p-2 [--pop-origin:bottom_left] dark:border-zinc-700">
                <a href={file.url} target="_blank" rel="noreferrer" aria-label={t("预览 {name}", "Preview {name}", { name: file.name })} className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-zinc-100 text-zinc-500 dark:bg-zinc-800">{file.category === "image" ? <Image src={file.url} alt={file.name} width={40} height={40} unoptimized className="h-full w-full object-cover" /> : <FileText size={20} />}</a>
                <div className="min-w-0 flex-1"><p className="truncate text-xs font-medium" title={file.name}>{file.name}</p><p className="mt-1 text-[11px] text-zinc-500">{formatAttachmentMeta(file, locale)}</p></div>
                <button type="button" disabled={busy} aria-label={t("移除 {name}", "Remove {name}", { name: file.name })} onClick={() => void removeAttachment(file.fileId)} className="rounded-full p-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 disabled:opacity-40 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"><X size={14} /></button>
              </li>
            ))}
          </ul>
        )}
        <textarea
          ref={textareaRef} value={input} onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (!e.nativeEvent.isComposing && e.key === "Enter" && !e.shiftKey && !/iPhone|iPad|iPod|Android/i.test(navigator.userAgent)) { e.preventDefault(); handleSend(); } }}
          onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); void addAttachments(Array.from(e.clipboardData.files)); } }}
          onFocus={() => setIsFocused(true)} onBlur={() => setIsFocused(false)}
          aria-label={t("消息", "Message")} placeholder={t("输入问题或描述任务，也可以添加文件…", "Ask a question, describe a task, or attach files…")}
          className="no-scrollbar block min-h-[44px] w-full resize-none border-none bg-transparent px-1.5 py-2 text-base text-zinc-800 placeholder-zinc-400 outline-none focus:ring-0 dark:text-zinc-100 dark:placeholder-zinc-500 md:text-[15px]" rows={1}
        />
        <div className="mt-1 flex items-center gap-1">
          <input ref={fileInputRef} type="file" multiple accept={attachmentAccept} aria-label={t("选择图片或附件", "Choose images or attachments")} className="hidden" disabled={busy || attachments.length >= MAX_CHAT_ATTACHMENTS} onChange={(e) => { const files = Array.from(e.target.files); e.target.value = ""; void addAttachments(files); }} />
          <button type="button" aria-label={t("上传图片或附件", "Upload images or attachments")} title={t("上传图片或附件，最多 5 个，每个 20 MB", "Upload up to 5 images or attachments, 20 MB each")} disabled={busy || attachments.length >= MAX_CHAT_ATTACHMENTS} onClick={() => fileInputRef.current.click()} className="icon-button h-9 w-9 shrink-0 rounded-full hover:!text-primary disabled:opacity-40 disabled:active:scale-100">
            {operation === "upload" ? <Loader2 size={19} className="animate-spin" /> : <Paperclip size={19} />}
          </button>
          <VoiceInput disabled={loading || Boolean(operation)} onBusyChange={(v) => { opLock.current = v; setVoiceBusy(v); }} onText={(txt) => setInput((cur) => `${cur}${cur && txt ? "\n" : ""}${txt}`)} onError={setError} />
          <button
            onClick={canStop ? onStop : handleSend} disabled={!canStop && (busy || (!input.trim() && !attachments.length))} type="button"
            aria-label={canStop ? t("停止生成", "Stop generating") : t("发送", "Send")}
            className={`ml-auto flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-all duration-200 active:scale-90 disabled:cursor-not-allowed ${canStop ? "bg-red-500 text-white hover:bg-red-600" : "btn-primary disabled:bg-zinc-100 disabled:text-zinc-400 dark:disabled:bg-zinc-800 dark:disabled:text-zinc-600"}`}
          >{canStop ? <Square size={18} fill="currentColor" /> : <ArrowUp size={18} strokeWidth={2.5} />}</button>
        </div>
        {operation === "upload" && <p role="status" className="mt-2 truncate text-xs text-zinc-500">{t("正在上传 {name}…", "Uploading {name}…", { name: uploadName })}</p>}
        {error && <p role="alert" className="mt-2 text-xs text-red-500">{localizeMessage(error)}</p>}
      </div>
    </div>
  );
}
