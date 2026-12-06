"use client";
import { useI18n } from "@/lib/client/i18n";
import { Download, Loader2, X } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import Image from "next/image";
import { downloadBlob } from "@/lib/client/messageExport";
import Modal from "./Modal";

const isDownloadableUrl = (src) => typeof src === "string" && (src.startsWith("/api/files/") || (() => { try { return /^https?:$/.test(new URL(src).protocol); } catch { return false; } })());
const extractFilename = (src) => { try { const name = new URL(src, window.location.origin).pathname.split("/").pop(); return name && /\.\w{2,4}$/.test(name) ? name : "image.png"; } catch { return "image.png"; } };

export default function ImageLightbox({ open, onClose, src }) {
  const { t } = useI18n();
  const [downloading, setDownloading] = useState(false), [downloadError, setDownloadError] = useState(null), [loadedSrc, setLoadedSrc] = useState(null);
  const closeRef = useRef(null);
  const handleDownload = useCallback(async () => {
    if (!src || downloading) return;
    setDownloading(true); setDownloadError(null);
    try {
      const res = await fetch(src);
      if (!res.ok) throw new Error(t("下载失败（{status}），请重试。", "Download failed ({status}). Please try again.", { status: res.status }));
      downloadBlob(await res.blob(), extractFilename(src));
    } catch (error) { setDownloadError({ src, message: error.message }); }
    finally { setDownloading(false); }
  }, [src, downloading, t]);
  return (
    <Modal open={open} onClose={onClose} ariaLabel={t("查看大图", "Full-size image")} zIndex="z-[80]" backdropClass="bg-black/75" containerClass="p-3" panelClass="flex max-h-[80vh] min-h-[120px] min-w-[120px] max-w-[90vw] items-center justify-center overflow-hidden rounded-2xl" initialFocusRef={closeRef}>
      {loadedSrc !== src && <div className="absolute inset-0 flex items-center justify-center"><Loader2 size={26} className="animate-spin text-white/70 motion-reduce:animate-none" /></div>}
      <div className="absolute right-2 top-2 z-10 flex items-center gap-2">
        {isDownloadableUrl(src) && <button type="button" onClick={handleDownload} disabled={downloading} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/15 bg-black/50 px-3 text-xs font-medium text-white/90 transition-colors hover:bg-black/70 disabled:opacity-50" title={t("下载原图", "Download original image")}><Download size={14} />{downloading ? t("下载中…", "Downloading…") : t("下载", "Download")}</button>}
        <button ref={closeRef} type="button" onClick={onClose} className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-black/50 text-white/85 transition-colors hover:bg-black/70 hover:text-white" aria-label={t("关闭", "Close")}><X size={16} /></button>
      </div>
      {src && <Image src={src} alt={t("查看大图", "Full-size image")} width={1200} height={800} unoptimized onLoad={() => setLoadedSrc(src)} className="block max-h-[80vh] w-auto max-w-[90vw] rounded-xl object-contain" draggable={false} />}
      {downloadError?.src === src && <p role="alert" className="pointer-events-none fixed inset-x-4 bottom-4 z-10 mx-auto max-w-xl rounded-lg bg-black/85 p-3 text-sm text-white">{downloadError.message}</p>}
    </Modal>
  );
}
