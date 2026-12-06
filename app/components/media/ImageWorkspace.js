"use client";
import { useEffect, useRef, useState } from "react";
import NextImage from "next/image";
import { ImagePlus, Loader2, RefreshCw, Sparkles, Upload, X } from "lucide-react";
import { useI18n } from "@/lib/client/i18n";
import Select from "@/app/components/common/Select";
import ImageResults, { ImageResultCard } from "@/app/components/media/ImageResults";
import { ApplyGlobalMediaButton, MediaWorkspaceHeading } from "@/app/components/media/MediaShell";
import ConfirmModal from "@/app/components/modals/ConfirmModal";
import { apiJson } from "@/lib/client/apiClient";
import { editImage, generateImage } from "@/lib/media/client/media";
import { getImageCountOptions, IMAGE_MODEL, IMAGE_MODEL_OPTIONS, getImageModelConfig, getImageModelOption, validateImageOptions, validateImageReferences } from "@/lib/media/shared/models";

const FieldRow = ({ id, label, children }) => <div className="space-y-2"><label htmlFor={id} className="text-sm font-medium">{label}</label>{children}</div>;

function ImageHistory({ refreshKey, onDeleted }) {
  const { t, formatDate, localizeMessage } = useI18n();
  const [hist, setHist] = useState({ images: [], cursor: null, loading: true, error: "" });
  const [deleting, setDeleting] = useState(null), [busy, setBusy] = useState(false);
  const reqId = useRef(0);
  const fetchHistory = async (cursor = null, signal) => {
    const id = ++reqId.current;
    if (cursor || !signal) setHist((h) => ({ ...h, loading: true, error: "" }));
    try {
      const url = cursor ? `/api/media/image/history?cursor=${encodeURIComponent(cursor)}` : "/api/media/image/history";
      const d = await apiJson(url, signal ? { signal } : undefined);
      if (id === reqId.current && !signal?.aborted) setHist((h) => ({ images: cursor ? [...h.images, ...d.images] : d.images, cursor: d.nextCursor, loading: false, error: "" }));
    } catch (e) { if (id === reqId.current && !signal?.aborted) setHist((h) => ({ ...h, loading: false, error: e.message })); }
  };
  useEffect(() => { const c = new AbortController(); void fetchHistory(null, c.signal); return () => c.abort(); }, [refreshKey]);
  const remove = async () => {
    const file = deleting;
    setDeleting(null); setBusy(true); setHist((h) => ({ ...h, error: "" }));
    try {
      await apiJson(`/api/media/image/history/${encodeURIComponent(file.fileId)}`, { method: "DELETE" });
      reqId.current += 1;
      setHist((h) => ({ ...h, loading: false, images: h.images.filter((x) => x.fileId !== file.fileId) }));
      onDeleted?.(file.fileId);
    } catch (e) { setHist((h) => ({ ...h, error: e.message })); } finally { setBusy(false); }
  };
  return (
    <section className="mt-10 border-t border-zinc-200 pt-7" aria-labelledby="image-history-title">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h2 id="image-history-title" className="text-base font-semibold">{t("图片记录", "Image history")}</h2>
        <button type="button" disabled={hist.loading || busy} onClick={() => void fetchHistory()} className="admin-button"><RefreshCw size={15} className={hist.loading ? "animate-spin motion-reduce:animate-none" : ""} />{t("刷新记录", "Refresh history")}</button>
      </div>
      {hist.error && <p role="alert" className="mb-4 text-sm text-red-600">{localizeMessage(hist.error)}</p>}
      {!hist.loading && !hist.images.length && !hist.error && <p className="py-8 text-sm text-zinc-500">{t("生成的图片会保存在这里，换页后也可以继续查看、下载和删除。", "Generated images are saved here. Return any time to view, download, or delete them.")}</p>}
      <div className="grid gap-5 lg:grid-cols-2">
        {hist.images.map((f) => <ImageResultCard key={f.fileId} imageUrl={f.url} title={formatDate(f.createdAt, { dateStyle: "medium", timeStyle: "short" })} onDelete={() => setDeleting(f)} deleteLabel={t("删除图片", "Delete image")} deleteDisabled={busy} />)}
      </div>
      {hist.loading && <p role="status" className="py-5 text-sm text-zinc-500">{t("正在读取图片记录…", "Loading image history…")}</p>}
      {hist.cursor && <button type="button" disabled={hist.loading || busy} onClick={() => void fetchHistory(hist.cursor)} className="admin-button mt-5">{t("加载更多", "Load more")}</button>}
      <ConfirmModal open={Boolean(deleting)} title={t("删除图片", "Delete image")} message={t("删除这张图片及其保存文件？此操作无法撤销。", "Delete this image and its saved file? This action is permanent.")} confirmText={t("删除", "Delete")} danger onClose={() => setDeleting(null)} onConfirm={remove} />
    </section>
  );
}

export default function ImageWorkspace({ canManageDefaults = false, serviceEnabled = true }) {
  const { t, locale, formatNumber, localizeMessage } = useI18n();
  const [mode, setMode] = useState("generate"), [prompt, setPrompt] = useState(""), [model, setModel] = useState(IMAGE_MODEL), [count, setCount] = useState(1);
  const [sizesByModel, setSizesByModel] = useState(() => Object.fromEntries(IMAGE_MODEL_OPTIONS.map(({ id }) => [id, getImageModelConfig(id).defaultSize])));
  const [sourceImages, setSourceImages] = useState([]), [sourceInputKey, setSourceInputKey] = useState(0);
  const [runState, setRunState] = useState({ generating: false, notice: "", error: "", failed: false, results: [], submittedCount: 1, resultMode: "generate", rev: 0 });
  const controllerRef = useRef(null), sourceRef = useRef([]);
  const modelConfig = getImageModelConfig(model, locale), modelOption = getImageModelOption(model, locale), size = sizesByModel[modelOption.id];
  const selectedOptions = { model, size, count, ...(modelConfig.fixedQuality ? { quality: modelConfig.fixedQuality } : {}) };
  let validatedOptions = null, optionsError = "", referenceError = "";
  try { validatedOptions = validateImageOptions(selectedOptions, locale); } catch (e) { optionsError = e.message; }
  const missingRefs = mode === "edit" && !sourceImages.length;
  if (mode === "edit" && !missingRefs) { try { validateImageReferences(model, sourceImages.map(({ file }) => file), { requireImages: true, locale }); } catch (e) { referenceError = e.message; } }
  const validationError = optionsError || referenceError;
  const displayedError = Array.isArray(runState.error) ? t(...runState.error) : localizeMessage(runState.error || validationError);
  useEffect(() => () => { controllerRef.current?.abort(); controllerRef.current = null; sourceRef.current.forEach(({ previewUrl }) => URL.revokeObjectURL(previewUrl)); }, []);
  const clearErr = () => setRunState((s) => ({ ...s, error: "" }));
  const handleModeChange = (next) => { setMode(next); setRunState((s) => ({ ...s, error: "", failed: false, notice: "", results: [], resultMode: next })); };
  const handleSourceImagesChange = (fileList) => {
    clearErr(); setSourceInputKey((v) => v + 1);
    const files = Array.from(fileList || []);
    if (!files.length) return;
    try { validateImageReferences(model, [...sourceImages.map(({ file }) => file), ...files], { locale }); }
    catch (e) { setRunState((s) => ({ ...s, error: e.message })); return; }
    setSourceImages((cur) => { const next = [...cur, ...files.map((file) => ({ file, previewUrl: URL.createObjectURL(file) }))]; sourceRef.current = next; return next; });
  };
  const removeSource = (url) => {
    clearErr();
    setSourceImages((cur) => {
      const target = cur.find((x) => x.previewUrl === url);
      if (target) URL.revokeObjectURL(target.previewUrl);
      const next = cur.filter((x) => x.previewUrl !== url);
      sourceRef.current = next; return next;
    });
  };
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!serviceEnabled || controllerRef.current) return;
    const trimmed = prompt.trim(), failLocal = (error) => setRunState((s) => ({ ...s, error, failed: false, notice: "" }));
    if (!trimmed) { failLocal(["请输入图片描述", "Enter an image description"]); return; }
    if (trimmed.length > modelConfig.promptMaxLength) { failLocal(["描述最多支持 {count} 个字符", "Descriptions can contain up to {count} characters", { count: formatNumber(modelConfig.promptMaxLength) }]); return; }
    if (validationError || !validatedOptions) { failLocal(validationError); return; }
    const c = new AbortController(); controllerRef.current = c;
    setRunState((s) => ({ ...s, generating: true, error: "", failed: false, notice: "", results: [], submittedCount: validatedOptions.count }));
    try {
      const generated = mode === "edit"
        ? await editImage({ prompt: trimmed, ...validatedOptions, images: sourceImages.map(({ file }) => file) }, { signal: c.signal })
        : await generateImage({ prompt: trimmed, ...validatedOptions }, { signal: c.signal });
      if (!c.signal.aborted && controllerRef.current === c) setRunState((s) => ({ ...s, results: generated, rev: s.rev + 1, resultMode: mode }));
    } catch (err) {
      if (!c.signal.aborted && controllerRef.current === c) setRunState((s) => ({ ...s, results: err.results || s.results, failed: true, error: err instanceof Error ? err.message : ["图片处理失败，请稍后再试", "Image processing failed. Please try again later."] }));
    } finally {
      if (controllerRef.current === c) { controllerRef.current = null; setRunState((s) => ({ ...s, generating: false })); }
    }
  };
  const { generating, notice, failed, results, submittedCount, resultMode, rev } = runState;
  const maxRefs = modelConfig.maxReferenceImages;
  return (
    <div className="space-y-6">
      <MediaWorkspaceHeading title={t("图片生成", "Image generation")} description={t("用文字描绘画面，或上传参考图片进行编辑。", "Describe an image to generate it, or upload reference images to edit.")} modelLabel={modelConfig.name} />
      <div className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-700 sm:p-6">
        <form onSubmit={handleSubmit} className="space-y-5">
          {displayedError && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-600 dark:text-red-300">
              <span role="alert">{displayedError}</span>
              {failed && !validationError && <button type="submit" disabled={generating} className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-medium text-red-600 hover:bg-red-100 disabled:opacity-50 dark:text-red-300 dark:hover:bg-red-950/50"><RefreshCw className="h-3 w-3" /> {t("重试", "Retry")}</button>}
            </div>
          )}
          <div role="group" aria-label={t("处理方式", "Mode")} className="relative grid grid-cols-2 gap-2 rounded-xl border border-zinc-200 p-1 dark:border-zinc-700">
            {[["generate", Sparkles, t("生成图片", "Generate image")], ["edit", ImagePlus, t("编辑图片", "Edit image")]].map(([id, Icon, label]) => (
              <button key={id} type="button" aria-pressed={mode === id} disabled={generating} onClick={() => handleModeChange(id)} className={`relative flex h-11 items-center justify-center gap-2 rounded-lg text-sm font-semibold transition-colors ${mode === id ? "selection-surface text-zinc-800" : "text-zinc-500 hover:text-zinc-700"}`}><Icon className="h-4 w-4" /> {label}</button>
            ))}
          </div>
          <FieldRow id="image-model" label={t("图片模型", "Image model")}><Select disabled={generating} id="image-model" value={modelOption.id} onChange={(v) => { setModel(v); clearErr(); }} size="lg" options={IMAGE_MODEL_OPTIONS.map((o) => ({ id: o.id, label: o.name }))} /></FieldRow>
          {modelOption.modes.length > 0 && <FieldRow id="image-generation-mode" label={t("生成模式", "Generation mode")}><Select disabled={generating} id="image-generation-mode" value={model} onChange={(v) => { setModel(v); clearErr(); }} size="lg" options={modelOption.modes} /></FieldRow>}
          {mode === "edit" && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="source-images" className="text-sm font-medium">{t("参考图片", "Reference images")}</label>
                <span className="text-xs text-zinc-500">{t("已选 {count}/{max} 张", "{count}/{max} images selected", { count: formatNumber(sourceImages.length), max: formatNumber(maxRefs) })}</span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label htmlFor="source-images" className={`flex min-h-[164px] flex-col items-center justify-center rounded-xl border border-dashed border-zinc-300 px-4 py-5 text-center text-sm text-zinc-500 transition-colors focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/30 ${sourceImages.length >= maxRefs || generating ? "cursor-not-allowed opacity-70" : "cursor-pointer hover:border-primary hover:text-primary"}`}>
                  <Upload className="mb-2 h-6 w-6" />
                  <span className="font-medium">{sourceImages.length >= maxRefs ? t("已选满，移除后可继续添加", "Limit reached. Remove an image to add another.") : sourceImages.length > 0 ? t("继续添加参考图片", "Add more reference images") : t("选择参考图片", "Choose reference images")}</span>
                  <span className="mt-1 text-xs">{t("可一次选择多张，最多 {count} 张", "Select multiple images, up to {count} in total", { count: formatNumber(maxRefs) })}</span>
                  <span className="mt-1 text-xs">{t("每张最多 {single} MB，合计最多 {total} MB", "Up to {single} MB per image and {total} MB in total", { single: formatNumber(modelConfig.maxImageBytes / 1048576), total: formatNumber(modelConfig.maxTotalImageBytes / 1048576) })}</span>
                  {modelConfig.service === "micu" && <span className="mt-1 text-xs">{t("支持 PNG、JPEG、WebP", "PNG, JPEG, and WebP supported")}</span>}
                  <input key={sourceInputKey} id="source-images" type="file" accept={[...modelConfig.mimeTypes, ...modelConfig.extensions.map((ext) => `.${ext}`)].join(",")} multiple disabled={generating || sourceImages.length >= maxRefs} className="sr-only" onChange={(e) => handleSourceImagesChange(e.target.files)} />
                </label>
                {sourceImages.map(({ file, previewUrl }, idx) => (
                  <div key={previewUrl} className="overflow-hidden rounded-xl border border-zinc-200 bg-zinc-50 dark:border-zinc-700">
                    <div className="relative h-[132px]">
                      <NextImage src={previewUrl} alt={t("第 {index} 张参考图片：{name}", "Reference image {index}: {name}", { index: formatNumber(idx + 1), name: file.name })} fill sizes="(max-width: 639px) 100vw, (max-width: 1023px) 50vw, 25vw" unoptimized className="object-contain" />
                      <span className="absolute left-2 top-2 rounded-full bg-black/60 px-2 py-1 text-xs text-white">{t("第 {index} 张", "Image {index}", { index: formatNumber(idx + 1) })}</span>
                      <button type="button" disabled={generating} onClick={() => removeSource(previewUrl)} className="absolute right-2 top-2 inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/75 disabled:opacity-50" aria-label={t("移除第 {index} 张参考图片", "Remove reference image {index}", { index: formatNumber(idx + 1) })}><X className="h-4 w-4" /></button>
                    </div>
                    <p className="truncate px-3 py-2 text-xs text-zinc-500" title={file.name}>{file.name}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
          <FieldRow id="image-prompt" label={t("图片描述", "Image description")}>
            <textarea
              id="image-prompt" disabled={generating} value={prompt} onChange={(e) => setPrompt(e.target.value)} maxLength={modelConfig.promptMaxLength}
              placeholder={mode === "edit" ? t("描述你想修改的地方", "Describe what you want to change") : t("描述你想生成的画面", "Describe the image you want to create")}
              className="min-h-[140px] w-full rounded-xl border border-zinc-200 bg-white px-4 py-3 text-sm outline-none transition-colors placeholder:text-zinc-400 focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:opacity-60 dark:border-zinc-700"
            />
            <div aria-live="polite" className="text-right text-xs tabular-nums text-zinc-500">{formatNumber(prompt.length)}/{formatNumber(modelConfig.promptMaxLength)}</div>
          </FieldRow>
          <FieldRow id="image-size" label={t("图片比例", "Image aspect ratio")}><Select disabled={generating} id="image-size" value={size} onChange={(v) => { setSizesByModel((c) => ({ ...c, [modelOption.id]: v })); clearErr(); }} size="lg" options={modelConfig.sizes} /></FieldRow>
          <FieldRow id="image-count" label={t("图片数量", "Image count")}><Select id="image-count" ariaLabel={t("图片数量", "Image count")} value={count} onChange={setCount} options={getImageCountOptions(locale)} disabled={generating} size="lg" /></FieldRow>
          {canManageDefaults && <ApplyGlobalMediaButton section="image" value={selectedOptions} disabled={generating || Boolean(optionsError)} />}
          {missingRefs && <p className="text-sm text-zinc-500">{t("先添加至少 1 张参考图片。", "Add at least one reference image first.")}</p>}
          <button type="submit" disabled={!serviceEnabled || generating || Boolean(validationError) || missingRefs} className="btn-primary flex h-12 w-full items-center justify-center gap-2 rounded-xl font-medium disabled:cursor-not-allowed disabled:opacity-60">
            {generating ? <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" /> : <Sparkles className="h-5 w-5" />}
            {generating ? t("处理中…", "Processing…") : mode === "edit" ? t("编辑图片", "Edit image") : t("生成图片", "Generate image")}
          </button>
          {generating && (
            <button type="button" onClick={() => { if (controllerRef.current && !controllerRef.current.signal.aborted) { controllerRef.current.abort(); setRunState((s) => ({ ...s, notice: ["已取消本次请求", "Request cancelled"] })); } }} className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-zinc-300 text-sm font-medium text-zinc-600 transition-colors hover:bg-zinc-100"><X className="h-4 w-4" /> {t("取消", "Cancel")}</button>
          )}
          {notice && <p role="status" className="text-sm text-zinc-500">{t(...notice)}</p>}
        </form>
      </div>
      {generating ? <ImageResults loading count={submittedCount} title={mode === "edit" ? t("正在编辑图片，请稍候…", "Editing images…") : t("正在生成图片，请稍候…", "Generating images…")} />
        : results.length ? <ImageResults results={results} title={resultMode === "edit" ? t("编辑后的图片", "Edited image") : t("生成的图片", "Generated image")} />
        : (
          <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-zinc-300 p-8 text-center">
            <p className="text-sm font-medium text-zinc-600">{mode === "edit" ? t("编辑后的图片会显示在这里", "Your edited images will appear here") : t("生成的图片会显示在这里", "Your generated images will appear here")}</p>
            <p className="text-xs text-zinc-500">{mode === "edit" ? t("上传参考图片，描述修改要求，点击「编辑图片」。", "Upload reference images, describe your changes, then select “Edit image”.") : t("输入画面描述，点击「生成图片」。", "Describe an image, then select “Generate image”.")}</p>
          </div>
        )}
      <ImageHistory refreshKey={rev} onDeleted={(fileId) => setRunState((s) => ({ ...s, results: s.results.filter((x) => x.fileId !== fileId) }))} />
    </div>
  );
}
