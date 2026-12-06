"use client";
import { useI18n } from "@/lib/client/i18n";
import { useState } from "react";
import { Download, ImagePlus, Loader2, Maximize2, Trash2 } from "lucide-react";
import ImageLightbox from "@/app/components/modals/ImageLightbox";

export function ImageResultCard({ imageUrl, title, onDelete, deleteLabel, deleteDisabled = false }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (!imageUrl) return null;
  const heading = title ?? t("生成的图片", "Generated image");
  const actionCls = "inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-zinc-600 transition-colors hover:bg-primary/10 hover:text-primary";
  return (
    <div className="min-w-0 space-y-4 rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-700 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 truncate text-sm font-semibold text-zinc-700">{heading}</div>
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => setOpen(true)} className={actionCls}><Maximize2 className="h-3.5 w-3.5" /> {t("放大", "Enlarge")}</button>
          <a href={imageUrl} download className={actionCls}><Download className="h-3.5 w-3.5" /> {t("下载", "Download")}</a>
          {onDelete && <button type="button" aria-label={deleteLabel} disabled={deleteDisabled} onClick={onDelete} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-zinc-600 transition-colors hover:bg-red-50 hover:text-red-600 disabled:opacity-50"><Trash2 className="h-3.5 w-3.5" /> {t("删除", "Delete")}</button>}
        </div>
      </div>
      <button type="button" onClick={() => setOpen(true)} aria-label={t("查看大图：{title}", "View full size: {title}", { title: heading })} className="block w-full cursor-zoom-in overflow-hidden rounded-xl border border-zinc-200 bg-zinc-50 dark:border-zinc-700">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={imageUrl} alt={heading} loading="lazy" decoding="async" className="mx-auto max-h-[640px] min-h-[160px] w-auto max-w-full object-contain" />
      </button>
      <ImageLightbox open={open} onClose={() => setOpen(false)} src={imageUrl} />
    </div>
  );
}

export default function ImageResults({ results = [], loading = false, count = results.length, title }) {
  const { t, formatNumber, localizeMessage } = useI18n();
  const heading = title ?? t("生成的图片", "Generated image");
  const items = loading ? Array.from({ length: count }) : results;
  return (
    <div className={`grid gap-4 ${items.length > 1 ? "sm:grid-cols-2" : "grid-cols-1"}`} aria-busy={loading} aria-live="polite">
      {items.map((item, idx) => loading ? (
        <div key={idx} className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-700">
          <div className="flex items-center gap-2 text-sm font-semibold"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none text-primary" />{heading}{count > 1 ? t("（{index}/{count}）", " ({index}/{count})", { index: formatNumber(idx + 1), count: formatNumber(count) }) : ""}</div>
          <div className="flex h-[320px] items-center justify-center rounded-xl bg-primary/5 text-primary/60"><ImagePlus className="h-10 w-10 animate-pulse motion-reduce:animate-none" aria-hidden="true" /></div>
        </div>
      ) : item.success ? (
        <ImageResultCard key={idx} imageUrl={item.url} title={items.length > 1 ? `${heading} ${formatNumber(idx + 1)}` : heading} />
      ) : (
        <div key={idx} role="alert" className="flex min-h-48 flex-col justify-center gap-2 rounded-2xl border border-red-200 bg-red-50 p-5">
          <p className="text-sm font-medium text-red-600 dark:text-red-400">{t("第 {index} 张生成失败", "Image {index} failed to generate", { index: formatNumber(idx + 1) })}</p>
          <p className="break-words text-sm text-zinc-600">{localizeMessage(item.message)}</p>
        </div>
      ))}
    </div>
  );
}
