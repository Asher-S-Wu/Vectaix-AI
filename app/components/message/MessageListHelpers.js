"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Image from "next/image";
import { Download, ExternalLink, FileText, Globe, LoaderCircle, Share2, Square, Volume2, X } from "lucide-react";
import { useI18n } from "@/lib/client/i18n";
import { translate } from "@/lib/shared/i18n.mjs";
import BrandMark from "../common/BrandMark";
import avatarStyles from "../common/BrandMark.module.css";
import Modal from "../modals/Modal";
import { useToast } from "../common/ToastProvider";
import { apiJson } from "@/lib/client/apiClient";
import { formatAttachmentMeta } from "@/lib/shared/messageAttachments";
import { toFileDownloadUrl } from "@/lib/shared/fileUrls";
import { getWebBrowsingToolTitle, isWebBrowsingIdentifier, normalizeWebBrowsingIdentifier } from "@/lib/shared/webBrowsing";

const PENDING_RUN_TEXTS = new Set(["正在处理中…", "Working…"]);
const subscribeNothing = () => () => {};
const getDomain = (url) => { try { return new URL(url).hostname.replace("www.", ""); } catch { return ""; } };
export const isPendingRunText = (text) => typeof text === "string" && PENDING_RUN_TEXTS.has(text.trim());
export const normalizeCopiedText = (text) => text.replace(/\r\n/g, "\n").replace(/\u00A0/g, " ").replace(/\n{3,}/g, "\n\n");

export function buildCopyText(msg, locale) {
  if (!msg) return "";
  const raw = typeof msg.content === "string" && msg.content.trim() ? msg.content : Array.isArray(msg.parts) ? msg.parts.map((p) => (typeof p?.text === "string" ? p.text.trim() : p?.fileData?.name ? translate(locale, "[附件] {name}", "[Attachment] {name}", { name: p.fileData.name }) : "")).filter(Boolean).join("\n\n") : "";
  return normalizeCopiedText(msg.role === "model" ? raw.replace(/<thinking>[\s\S]*?<\/thinking>/gi, "") : raw);
}

export function normalizeFallbackToolTimeline(tools, locale) {
  if (!Array.isArray(tools) || !tools.length) return [];
  return tools.filter((tool) => tool?.id).map((tool) => {
    const apiName = typeof tool.apiName === "string" ? tool.apiName : "", base = { id: `timeline_${tool.id}`, status: tool.status === "error" ? "error" : "done", message: typeof tool.content === "string" ? tool.content : "" };
    if (apiName === "search") return { ...base, kind: "search", query: typeof tool.arguments?.query === "string" ? tool.arguments.query : "" };
    if (apiName === "crawlSinglePage" || apiName === "crawlMultiPages") return { ...base, kind: "reader", url: (typeof tool.arguments?.url === "string" && tool.arguments.url) || (Array.isArray(tool.arguments?.urls) ? tool.arguments.urls.find((u) => typeof u === "string" && u.trim()) : "") || "" };
    const id = normalizeWebBrowsingIdentifier(tool.identifier);
    return { ...base, kind: "tool", content: (typeof tool.title === "string" && tool.title) || (isWebBrowsingIdentifier(id) ? getWebBrowsingToolTitle(apiName, locale) : translate(locale, "工具调用", "Tool call")) };
  });
}

export const AIAvatar = ({ size = 24, className = "", phase = 0 }) => <span className={`${avatarStyles.avatar} ${className}`.trim()} data-phase={phase % 4} style={{ width: size, height: size }}><BrandMark size={size} eyesClassName={avatarStyles.avatarEyes} /></span>;

export function LoadingSweepText({ text, className = "", ariaText }) {
  const { t } = useI18n(), value = text ?? t("加载中", "Loading");
  return <span className={`loading-sweep ${className}`.trim()} data-text={value} aria-label={ariaText || (value === "..." ? t("加载中", "Loading") : value)}>{value === "..." ? <><span className="jump-dot">.</span><span className="jump-dot">.</span><span className="jump-dot">.</span></> : value}</span>;
}

export function Thumb({ src, previewSrc = "", className = "", onClick }) {
  const { t } = useI18n(), [loadedSrc, setLoadedSrc] = useState("");
  useEffect(() => {
    if (!src || !previewSrc || previewSrc === src) return;
    let cancelled = false;
    const img = Object.assign(new window.Image(), { onload: () => { if (!cancelled) setLoadedSrc(src); }, src });
    return () => { cancelled = true; img.onload = null; };
  }, [src, previewSrc]);
  if (!src) return null;
  const activeSrc = previewSrc && previewSrc !== src && loadedSrc !== src ? previewSrc : src;
  return (
    <button type="button" onClick={() => onClick?.(activeSrc)} className={`group/thumb block rounded-lg text-left ${className}`} aria-label={t("查看大图", "View full-size image")}>
      <Image src={activeSrc} alt={t("图片附件", "Image attachment")} width={280} height={240} unoptimized className="block h-auto max-h-[180px] w-auto max-w-[240px] rounded-lg border border-zinc-200 bg-zinc-50 object-cover transition-opacity group-hover/thumb:opacity-90 sm:max-h-[240px] sm:max-w-[280px]" loading="lazy" decoding="async" />
    </button>
  );
}

export function AttachmentCard({ file, compact = false }) {
  const { t, locale } = useI18n();
  if (!file?.name) return null;
  const downloadUrl = typeof file.url === "string" && file.url.startsWith("/api/files/") ? toFileDownloadUrl(file.url) : null;
  return (
    <div className={`flex w-full max-w-sm items-center gap-3 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-zinc-800 ${compact ? "sm:min-w-[220px]" : "sm:min-w-[240px]"}`}>
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-zinc-500"><FileText size={18} /></div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-zinc-700" title={file.name}>{file.name}</div>
        <div className="truncate text-xs text-zinc-500">{formatAttachmentMeta(file, locale)}</div>
        {file.category === "audio" && file.url && <audio controls preload="metadata" src={file.url} className="mt-2 h-8 w-full max-w-[320px]" />}
        {file.category === "video" && file.url && <video controls preload="metadata" src={file.url} className="mt-2 max-h-48 w-full max-w-[320px] rounded-lg bg-black" />}
      </div>
      {downloadUrl && <a href={downloadUrl} className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-700" title={t("下载附件", "Download attachment")} aria-label={t("下载 {name}", "Download {name}", { name: file.name })}><Download size={15} /></a>}
    </div>
  );
}

export function Citations({ citations }) {
  const { t, formatNumber } = useI18n(), [open, setOpen] = useState(false), closeRef = useRef(null), seen = new Set();
  const unique = Array.isArray(citations) ? citations.filter((c) => c?.url && !seen.has(c.url) && seen.add(c.url)) : [];
  if (!unique.length) return null;
  return (
    <div className="mt-3 border-t border-zinc-200 pt-3">
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" className="inline-flex items-center gap-2 rounded-full bg-zinc-100 px-3 py-1.5 text-xs text-zinc-600 transition-colors hover:bg-zinc-200">
        <Globe size={13} className="text-zinc-500" /><span>{t("{count} 个信息来源", "{count} sources", { count: formatNumber(unique.length) })}</span>
        <span className="hidden max-w-[16rem] truncate text-zinc-500 sm:inline">{unique.slice(0, 3).map((c) => getDomain(c.url)).filter(Boolean).join("、")}</span>
      </button>
      <Modal open={open} onClose={() => setOpen(false)} ariaLabel={t("信息来源", "Sources")} zIndex="z-[70]" panelClass="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-4 shadow-pop dark:border-zinc-700" initialFocusRef={closeRef}>
        <div className="mb-3 flex items-center justify-between"><h2 className="flex items-center gap-2 text-sm font-medium text-zinc-800"><Globe size={14} />{t("信息来源", "Sources")}</h2><button ref={closeRef} type="button" onClick={() => setOpen(false)} className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-700" aria-label={t("关闭", "Close")}><X size={16} /></button></div>
        <div className="fade-scrollbar flex max-h-[60vh] flex-col gap-0.5 overflow-y-auto">
          {unique.map((c, idx) => {
            const domain = getDomain(c.url) || c.url;
            return <a key={idx} href={c.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-zinc-700 transition-colors hover:bg-zinc-100" title={c.title || c.url}><span className="min-w-0 flex-1"><span className="block truncate">{c.title || domain}</span><span className="block truncate text-xs text-zinc-500">{domain}</span></span><ExternalLink size={14} className="shrink-0 text-zinc-400" /></a>;
          })}
        </div>
      </Modal>
    </div>
  );
}

export function ReplyActions({ text }) {
  const { t, localizeMessage } = useI18n(), toast = useToast(), player = useRef(null), request = useRef(null), [state, setState] = useState("idle");
  const canShare = useSyncExternalStore(subscribeNothing, () => typeof navigator.share === "function", () => false);
  useEffect(() => () => { player.current?.pause(); request.current?.abort(); }, []);
  const speak = async () => {
    if (state !== "idle") { request.current?.abort(); player.current?.pause(); setState("idle"); return; }
    setState("loading"); const c = new AbortController(); request.current = c;
    try {
      const data = await apiJson("/api/voice/speak", { method: "POST", body: { text }, signal: c.signal });
      if (c.signal.aborted) return;
      const audio = Object.assign(new Audio(data.audioUrl), { onended: () => setState("idle"), onerror: () => { setState("idle"); toast.error(["音频播放失败", "Audio playback failed"]); } });
      player.current = audio; await audio.play(); setState("playing");
    } catch (err) { setState("idle"); if (err.name !== "AbortError") toast.error(localizeMessage(err.message)); }
    finally { request.current = null; }
  };
  const share = async () => { try { await navigator.share({ title: t("Vectaix AI 回复", "Vectaix AI reply"), text }); } catch (e) { if (e.name !== "AbortError") toast.error(["分享未完成", "Sharing was canceled or failed"]); } };
  const btnCls = "rounded-lg p-2 text-zinc-500 transition-colors hover:bg-primary/10 hover:text-primary", label = state === "idle" ? t("朗读回复", "Read aloud") : t("停止朗读", "Stop reading");
  return <>
    <button type="button" onClick={speak} title={label} aria-label={label} className={btnCls}>{state === "loading" ? <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" /> : state === "playing" ? <Square size={16} /> : <Volume2 size={16} />}</button>
    {canShare && <button type="button" onClick={share} title={t("分享回复", "Share reply")} aria-label={t("分享回复", "Share reply")} className={btnCls}><Share2 size={16} /></button>}
  </>;
}

export const hasToolRunPreview = (tool) => Boolean(tool && typeof tool === "object" && ((isWebBrowsingIdentifier(normalizeWebBrowsingIdentifier(tool.identifier)) && tool.state?.results?.length > 0) || tool.summary || tool.content));

export function ToolRunPreview({ tool }) {
  if (!hasToolRunPreview(tool)) return null;
  if (isWebBrowsingIdentifier(normalizeWebBrowsingIdentifier(tool.identifier)) && tool.state?.results?.length > 0) {
    return (
      <div className="fade-scrollbar mobile-scroll flex max-h-[320px] flex-col gap-1.5 overflow-y-auto overscroll-contain pr-1">
        {tool.state.results.slice(0, 20).map((item, idx) => item?.url ? (
          <a key={`${tool.id}-${idx}`} href={item.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-2.5 py-2 text-xs text-zinc-600 transition-colors hover:border-primary/40 hover:text-primary">
            <Globe size={14} className="shrink-0" /><span className="flex-1 truncate">{item.title || item.url}</span><ExternalLink size={12} className="shrink-0 opacity-60" />
          </a>
        ) : null)}
      </div>
    );
  }
  const text = (typeof tool.summary === "string" && tool.summary) || (typeof tool.content === "string" ? tool.content : "");
  return text ? <div className="fade-scrollbar max-h-60 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-600">{text}</div> : null;
}
