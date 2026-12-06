"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import NextImage from "next/image";
import { Check, Copy, Download, Edit3, RefreshCw, Trash2, X } from "lucide-react";
import { useI18n } from "@/lib/client/i18n";
import ImageResults from "@/app/components/media/ImageResults";
import Markdown from "../common/Markdown";
import TaskDelivery from "./TaskDelivery";
import ThinkingBlock from "./ThinkingBlock";
import ImageLightbox from "../modals/ImageLightbox";
import ConfirmModal from "../modals/ConfirmModal";
import VectaixMascot from "../common/VectaixMascot";
import { useToast } from "../common/ToastProvider";
import { exportMessageContent } from "@/lib/client/messageExport";
import { AttachmentCard, AIAvatar, ReplyActions, buildCopyText, normalizeCopiedText, Thumb, Citations, LoadingSweepText, isPendingRunText, normalizeFallbackToolTimeline } from "./MessageListHelpers";

const VALID_TIMELINE = new Set(["search", "reader", "thought", "tool", "planner", "writer", "image_gen"]);
const actionBtn = "rounded-lg p-2 text-zinc-500 transition-colors hover:bg-primary/10 hover:text-primary disabled:cursor-not-allowed disabled:opacity-40";

export default function MessageList({
  tasks = [], messages, loading, chatEndRef, listRef, onScroll,
  editingMsgIndex, editingContent, editingImages, fontSizeClass,
  onEditingContentChange, onEditingImageRemove, onCancelEdit, onSubmitEdit,
  onCopy, onDeleteModelMessage, onDeleteUserMessage, onRegenerateModelMessage, onStartEdit,
  userAvatar, userNickname, assistant, home = false,
}) {
  const { t, locale, formatNumber, localizeMessage } = useI18n();
  const exportLabels = { markdown: "Markdown", pdf: "PDF", docx: t("Word 文档", "Word document") };
  const editRef = useRef(null), exportMenuRef = useRef(null), copyTimerRef = useRef(null);
  const toast = useToast();
  const [lightboxSrc, setLightboxSrc] = useState(null), [confirm, setConfirm] = useState(null);
  const [exportIdx, setExportIdx] = useState(null), [copiedIdx, setCopiedIdx] = useState(null);
  const hasWaiting = messages.some((m) => m?.isWaitingFirstChunk);
  const hasStreaming = messages.some((m) => (m?.isStreaming && !m?.isWaitingFirstChunk) || m?.isSearching);
  useEffect(() => {
    const onDown = (e) => { if (!exportMenuRef.current?.contains(e.target)) setExportIdx(null); };
    const onKey = (e) => { if (e.key === "Escape") setExportIdx(null); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); clearTimeout(copyTimerRef.current); };
  }, []);
  const resizeEdit = useCallback(() => {
    const el = editRef.current;
    if (el) { el.style.height = "auto"; el.style.height = `${Math.max(el.scrollHeight, 24)}px`; }
  }, []);
  useEffect(() => {
    if (editingMsgIndex == null) return;
    resizeEdit();
    try { editRef.current?.focus({ preventScroll: true }); } catch { editRef.current?.focus(); }
    const scrollEdit = () => {
      const el = editRef.current, c = listRef?.current;
      if (el && c) c.scrollTo({ top: c.scrollTop + el.getBoundingClientRect().top - (c.getBoundingClientRect().top + c.clientHeight / 2), behavior: "auto" });
    };
    requestAnimationFrame(scrollEdit);
    const timer = setTimeout(scrollEdit, 80);
    return () => clearTimeout(timer);
  }, [editingMsgIndex, resizeEdit, listRef]);
  useEffect(() => { if (editingMsgIndex != null) resizeEdit(); }, [editingContent, editingMsgIndex, resizeEdit]);
  const handleCopy = async (idx, text) => {
    try {
      await onCopy(text); setCopiedIdx(idx); clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedIdx(null), 1600);
    } catch { toast.error(["复制失败，请检查浏览器的剪贴板权限。", "Could not copy. Check your browser's clipboard permission."]); }
  };
  const handleConfirm = async () => {
    const cur = confirm;
    if (!cur) return;
    if (cur.kind === "delete") (cur.role === "user" ? onDeleteUserMessage : onDeleteModelMessage)(cur.index);
    else {
      const idx = messages.findIndex((m) => m.id === cur.messageId);
      if (idx >= 0) await (cur.kind === "edit" ? onSubmitEdit() : onRegenerateModelMessage?.(idx));
    }
    setConfirm(null);
  };
  const handleExport = async (format, text) => {
    try {
      await exportMessageContent(format, text);
      toast.success(["已导出 {format}", "Exported as {format}", { format: format === "docx" ? ["Word 文档", "Word document"] : exportLabels[format] || ["文件", "File"] }]);
    } catch (err) { toast.error(localizeMessage(err?.message) || ["导出失败", "Export failed"]); }
    finally { setExportIdx(null); }
  };
  const handleBubbleCopy = (e) => {
    const sel = window.getSelection?.();
    if (sel?.rangeCount && e.currentTarget.contains(sel.anchorNode) && e.currentTarget.contains(sel.focusNode) && sel.toString()) {
      e.preventDefault(); e.clipboardData?.setData("text/plain", normalizeCopiedText(sel.toString()));
    }
  };
  const confirmMessage = confirm?.kind === "delete"
    ? (confirm.role === "user"
      ? t("删除这条消息、紧随其后的 AI 回复及对应任务成果？后续对话会保留。使用中的文件须先从相关消息移除引用。此操作无法撤销。", "Delete this message, its following AI reply, and its task results? Later messages will remain. Remove file references from other messages first. This action is permanent.")
      : t("删除这条 AI 回复及对应任务成果？使用中的文件须先从相关消息移除引用。此操作无法撤销。", "Delete this AI reply and its task results? Remove file references from other messages first. This action is permanent."))
    : t("这条消息的原回复、后续对话、任务历史与成果将永久删除，再从这里重新生成。确认继续？", "This will permanently delete the original reply, all later messages, task history, and results, then generate again from this message. Continue?");
  return (
    <div ref={listRef} data-message-list="" onScroll={onScroll} className={`fade-scrollbar mobile-scroll flex-1 overflow-y-auto overflow-x-hidden px-3 motion-safe:scroll-smooth motion-reduce:scroll-auto sm:px-4 ${home ? "flex flex-col" : "space-y-4 py-4"} ${fontSizeClass}`}>
      <ImageLightbox open={Boolean(lightboxSrc)} onClose={() => setLightboxSrc(null)} src={lightboxSrc} />
      <ConfirmModal
        open={Boolean(confirm)} onClose={() => setConfirm(null)} onConfirm={handleConfirm} danger message={confirmMessage}
        title={confirm?.kind === "delete" ? t("删除消息", "Delete message") : confirm?.kind === "edit" ? t("修改历史消息", "Edit an earlier message") : t("重新生成回复", "Regenerate reply")}
        confirmText={confirm?.kind === "delete" ? t("删除", "Delete") : t("确认并重新生成", "Confirm and regenerate")}
      />
      {!messages.length ? (
        loading ? <div className="flex h-full flex-col items-center justify-center"><LoadingSweepText text="..." ariaText={t("加载中", "Loading")} className="loading-sweep-dots text-xl" /></div>
          : <div className="vectaix-welcome"><VectaixMascot variant="welcome" size={84} /><h1>{t("你想完成什么？", "What would you like to work on?")}</h1></div>
      ) : messages.map((msg, i) => {
        const isModel = msg.role === "model";
        const displayParts = Array.isArray(msg.parts) && isModel ? msg.parts.filter((p) => !(typeof p?.text === "string" && isPendingRunText(p.text)) && !p?.thought) : msg.parts;
        const hasParts = Array.isArray(displayParts) && displayParts.some((p) => p?.inlineData?.url || p?.fileData?.name || p?.text?.trim());
        const hasVisible = typeof msg.content === "string" && msg.content.trim().length > 0 && !isPendingRunText(msg.content);
        const hasBody = hasVisible || (hasParts && displayParts.some((p) => p?.text?.trim()));
        const timeline = msg.thinkingTimeline?.length ? msg.thinkingTimeline : normalizeFallbackToolTimeline(msg.tools, locale);
        const hasTimeline = timeline.some((s) => VALID_TIMELINE.has(s?.kind));
        const showBubble = hasParts || hasVisible, canRegen = isModel && messages[i - 1]?.role === "user";
        const hasAnyModel = Boolean(msg.taskId || msg.thought || hasVisible || hasParts || msg.isSearching || msg.searchError || hasTimeline || msg.tools?.length);
        const isFailed = isModel && !hasAnyModel && !msg.isStreaming && !msg.isWaitingFirstChunk;
        if (isModel && !hasAnyModel && msg.isWaitingFirstChunk) return null;
        const copyText = !msg.isStreaming && !isFailed ? buildCopyText(msg, locale) : "";
        const orderedParts = hasParts ? (isModel ? displayParts.filter((p) => !p?.thought) : [...displayParts.filter((p) => p?.inlineData?.url), ...displayParts.filter((p) => p?.fileData?.name), ...displayParts.filter((p) => p?.text)]) : [];
        return (
          <div key={msg.id} className={`rise-in group mx-auto flex w-full max-w-4xl flex-col gap-3 ${isModel ? "items-start" : "items-end"}`}>
            {isModel && (hasAnyModel || (msg.isStreaming && !msg.isWaitingFirstChunk)) && (
              <div className="flex items-center gap-2 pl-1">
                {assistant?.avatarFileId ? <NextImage src={`/api/files/${assistant.avatarFileId}`} alt={assistant.name} width={24} height={24} unoptimized className="h-6 w-6 rounded-lg object-cover" /> : <AIAvatar size={24} phase={i} />}
                <span className="text-xs font-medium text-zinc-500">{assistant?.name}</span>
              </div>
            )}
            <div className={`flex w-full flex-col ${isModel ? "items-start" : "items-end"}`}>
              {!isModel && (
                <div className="mb-1 flex items-center gap-2 pr-1">
                  <span className="max-w-[150px] truncate text-xs font-medium text-zinc-500">{userNickname || t("你", "You")}</span>
                  {userAvatar ? <NextImage src={userAvatar} alt="" width={20} height={20} unoptimized className="h-5 w-5 rounded-md object-cover" /> : userNickname ? <div aria-hidden="true" className="flex h-5 w-5 items-center justify-center rounded-md bg-primary/15 text-[10px] font-semibold text-primary">{userNickname[0].toUpperCase()}</div> : null}
                </div>
              )}
              {isModel && (msg.thought || msg.isSearching || msg.searchError || hasTimeline) && <ThinkingBlock thought={msg.thought} isStreaming={msg.isThinkingStreaming} isSearching={msg.isSearching} searchError={msg.searchError} timeline={timeline} tools={msg.tools} bodyText={hasBody ? "1" : ""} showThoughtDetails />}
              {editingMsgIndex === i && !isModel ? (
                <div className="flex w-full flex-col items-end gap-2">
                  <div className="w-full max-w-full rounded-2xl border border-primary bg-white px-4 py-3 shadow-[0_0_0_3px_var(--primary-ring)] dark:bg-zinc-900">
                    {editingImages.length > 0 && (
                      <div className="mb-3 flex flex-wrap items-center gap-2">
                        {editingImages.map((img, idx) => (
                          <div key={img.id} className={`relative overflow-hidden rounded-lg border border-zinc-200 bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 ${img.file ? "w-full max-w-sm p-2 pr-8" : "h-16 w-16"}`}>
                            {img.preview ? <NextImage src={img.preview} alt={t("参考图片 {number}", "Reference image {number}", { number: formatNumber(idx + 1) })} fill sizes="64px" unoptimized className="object-cover" /> : img.file ? <AttachmentCard file={img.file} compact /> : null}
                            <button type="button" onClick={() => onEditingImageRemove(img.id)} className="absolute right-0.5 top-0.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-black/65 text-white hover:bg-black/80" aria-label={img.file ? t("移除 {name}", "Remove {name}", { name: img.file.name }) : t("移除参考图片 {number}", "Remove reference image {number}", { number: formatNumber(idx + 1) })}><X size={11} /></button>
                          </div>
                        ))}
                      </div>
                    )}
                    <textarea ref={editRef} value={editingContent} aria-label={t("编辑消息", "Edit message")} onChange={(e) => onEditingContentChange(e.target.value)} className="fade-scrollbar block max-h-[45vh] w-full resize-none overflow-y-auto bg-transparent p-0 text-sm leading-6 text-zinc-800 outline-none dark:text-zinc-100" />
                  </div>
                  <div className="flex gap-2">
                    <button type="button" onClick={onCancelEdit} className="rounded-lg px-3 py-2 text-sm text-zinc-600 hover:bg-zinc-100">{t("取消", "Cancel")}</button>
                    <button type="button" onClick={() => (messages.length > editingMsgIndex + 1 ? setConfirm({ kind: "edit", messageId: msg.id }) : onSubmitEdit())} disabled={loading || hasStreaming || (!editingContent.trim() && !editingImages.length)} className="btn-primary rounded-lg px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-40">{t("重新发送", "Resend")}</button>
                  </div>
                </div>
              ) : <>
                {showBubble && (
                  <div onCopy={handleBubbleCopy} className={`relative px-4 py-3 sm:px-5 sm:py-4 ${isModel ? "msg-bubble-ai w-full max-w-full md:max-w-[95%]" : "msg-bubble-user max-w-[92%] sm:max-w-[85%] md:max-w-[75%]"}`}>
                    {hasParts && isModel && msg.providerState?.media?.type === "image" ? (
                      <ImageResults results={displayParts.map((p) => (p.inlineData ? { success: true, ...p.inlineData } : { success: false, message: p.text }))} />
                    ) : hasParts ? (
                      <div className="flex flex-col gap-2">
                        {orderedParts.map((part, idx) => (part?.inlineData?.url ? <Thumb key={idx} src={part.inlineData.url} previewSrc={part.inlineData.localPreviewUrl} onClick={setLightboxSrc} /> : part?.fileData?.name ? <AttachmentCard key={idx} file={part.fileData} compact={!isModel} /> : part?.text?.trim() ? <Markdown key={idx} enableHighlight={!msg.isStreaming} enableMath>{part.text}</Markdown> : null))}
                      </div>
                    ) : <><Markdown enableHighlight={!msg.isStreaming} enableMath>{msg.content}</Markdown>{msg.isStreaming && <span className="stream-caret" aria-hidden="true" />}</>}
                    {isModel && !msg.isStreaming && msg.citations && <Citations citations={msg.citations} />}
                  </div>
                )}
                {isFailed && (
                  <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-600">
                    <span>{t("回复生成失败，请重试。", "The reply failed to generate. Please try again.")}</span>
                    {canRegen && <button type="button" onClick={() => setConfirm({ kind: "regenerate", messageId: msg.id })} disabled={loading || hasStreaming} className="shrink-0 rounded-lg bg-red-100 px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-200 disabled:opacity-40 dark:hover:bg-red-900/50">{t("重新生成", "Regenerate")}</button>}
                  </div>
                )}
                {isModel && msg.taskId && <TaskDelivery message={msg} task={tasks.find((x) => x._id === String(msg.taskId))} />}
                {!msg.isStreaming && !isFailed && (
                  <div className={`msg-actions mt-2 flex translate-y-1 flex-wrap gap-1 opacity-0 transition-all duration-200 group-focus-within:translate-y-0 group-focus-within:opacity-100 group-hover:translate-y-0 group-hover:opacity-100 ${isModel ? "" : "flex-row-reverse"}`}>
                    {isModel && showBubble && (
                      <div className="relative" ref={exportIdx === i ? exportMenuRef : null}>
                        <button type="button" onClick={() => setExportIdx((p) => (p === i ? null : i))} aria-haspopup="menu" aria-expanded={exportIdx === i} className={actionBtn} title={t("导出", "Export")} aria-label={t("导出消息", "Export message")}><Download size={16} /></button>
                        {exportIdx === i && (
                          <div role="menu" aria-label={t("导出格式", "Export format")} className={`pop-in absolute left-0 z-20 min-w-[150px] rounded-xl border border-zinc-200 bg-white p-1 shadow-pop dark:border-zinc-700 ${i >= messages.length - 2 ? "bottom-full mb-1" : "top-full mt-1"}`}>
                            {["markdown", "pdf", "docx"].map((fmt) => <button type="button" role="menuitem" key={fmt} onClick={() => handleExport(fmt, copyText)} className="w-full rounded-lg px-3 py-2 text-left text-sm text-zinc-700 hover:bg-zinc-100">{exportLabels[fmt]}</button>)}
                          </div>
                        )}
                      </div>
                    )}
                    {canRegen && <button type="button" onClick={() => setConfirm({ kind: "regenerate", messageId: msg.id })} disabled={loading || hasStreaming} className={actionBtn} title={t("重新生成", "Regenerate")} aria-label={t("重新生成", "Regenerate")}><RefreshCw size={16} /></button>}
                    {isModel && copyText.trim() && <ReplyActions text={copyText} />}
                    <button type="button" onClick={() => handleCopy(i, copyText)} className={`rounded-lg p-2 transition-colors ${copiedIdx === i ? "text-primary" : "text-zinc-500 hover:bg-primary/10 hover:text-primary"}`} title={copiedIdx === i ? t("已复制", "Copied") : t("复制内容", "Copy text")} aria-label={copiedIdx === i ? t("已复制", "Copied") : t("复制内容", "Copy text")}>{copiedIdx === i ? <Check size={16} /> : <Copy size={16} />}</button>
                    <button type="button" onClick={() => setConfirm({ kind: "delete", index: i, role: msg.role })} disabled={loading || hasStreaming} className="rounded-lg p-2 text-zinc-500 transition-colors hover:bg-red-50 hover:text-red-500 disabled:cursor-not-allowed disabled:opacity-40" title={t("删除", "Delete")} aria-label={t("删除消息", "Delete message")}><Trash2 size={16} /></button>
                    {!isModel && <button type="button" onClick={() => onStartEdit(i, msg)} disabled={loading || hasStreaming} className={actionBtn} title={t("编辑", "Edit")} aria-label={t("编辑消息", "Edit message")}><Edit3 size={16} /></button>}
                  </div>
                )}
              </>}
            </div>
          </div>
        );
      })}
      {messages.length > 0 && (loading || hasWaiting) && !hasStreaming && (
        <div className="mx-auto flex w-full max-w-4xl items-start gap-3">
          <AIAvatar size={24} />
          <div className="msg-bubble-ai px-5 py-3.5"><LoadingSweepText text="..." className="loading-sweep-dots text-xl" /></div>
        </div>
      )}
      <div ref={chatEndRef} />
    </div>
  );
}
