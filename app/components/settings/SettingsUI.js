"use client";
import { cloneElement, useCallback, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/lib/client/i18n";
import { apiJson } from "@/lib/client/apiClient";

export const inputClass = "w-full min-w-0 rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-zinc-400 hover:border-zinc-300 focus:border-primary focus:shadow-[0_0_0_3px_var(--primary-softer)] disabled:cursor-not-allowed disabled:opacity-60 dark:border-zinc-700";

export const Section = ({ title, description, children }) => (
  <section className="!mt-0 grid min-w-0 gap-5 border-t border-[var(--border-color)] py-8 first-of-type:border-t-0 first-of-type:pt-1 min-[900px]:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] min-[900px]:gap-12">
    <div><h3 className="text-base font-semibold leading-[1.4]">{title}</h3>{description && <p className="mt-1.5 max-w-[36ch] text-[13px] leading-[1.7] text-[var(--text-muted)]">{description}</p>}</div>
    <div className="flex min-w-0 flex-col gap-5">{children}</div>
  </section>
);

export function Field({ label, hint, children, ...props }) {
  const generatedId = useId(), id = props.id || children?.props.id || generatedId;
  const inputProps = { id, ...(hint ? { "aria-describedby": `${id}-hint` } : {}) };
  return (
    <div className="block space-y-2 text-sm">
      <label htmlFor={id} className="block font-medium">{label}</label>
      {children ? cloneElement(children, inputProps) : <input className={inputClass} {...props} {...inputProps} />}
      {hint && <span id={`${id}-hint`} className="block text-xs leading-5 text-zinc-500">{hint}</span>}
    </div>
  );
}

export function FileInput({ className = "", onChange, disabled, ...props }) {
  const { t } = useI18n(), [filename, setFilename] = useState("");
  return (
    <span className={`relative flex min-w-0 items-center gap-3 rounded-lg focus-within:ring-2 focus-within:ring-primary/30 ${disabled ? "opacity-50" : ""} ${className}`}>
      <span className="shrink-0 rounded-lg border border-zinc-200 px-3 py-1.5 text-zinc-700 dark:border-zinc-700">{t("选择文件", "Choose file")}</span>
      <span className="truncate text-zinc-500">{filename || t("未选择文件", "No file selected")}</span>
      <input {...props} type="file" disabled={disabled} className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed" onChange={(e) => { setFilename(e.target.files[0]?.name || ""); onChange?.(e); e.currentTarget.value = ""; }} />
    </span>
  );
}

export const Checkbox = ({ checked, onChange, disabled, children, className = "items-center gap-2 text-sm", inputCls = "h-4 w-4 accent-primary" }) => (
  <label className={`flex cursor-pointer ${className}`}><input type="checkbox" className={inputCls} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />{children}</label>
);

export const Toggle = ({ label, description, checked, onChange, disabled }) => (
  <label className={`flex items-center justify-between gap-5 py-2 text-sm ${disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}>
    <span><span className="block font-medium">{label}</span>{description && <span className="mt-1 block text-xs leading-5 text-zinc-500">{description}</span>}</span>
    <input className="switch" role="switch" type="checkbox" checked={checked === true} onChange={(e) => onChange(e.target.checked)} disabled={disabled} />
  </label>
);

export const Action = ({ children, primary, danger, className = "", ...props }) => {
  const variant = primary ? "btn-primary" : danger ? "border border-red-200 text-red-600 hover:bg-red-50" : "border border-zinc-200 bg-white text-zinc-700 hover:border-primary hover:text-primary dark:border-zinc-700";
  return <button type="button" className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100 ${variant} ${className}`} {...props}>{children}</button>;
};

export function ErrorNotice({ error }) {
  const { localizeMessage } = useI18n();
  return error ? <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:text-red-300">{localizeMessage(error)}</p> : null;
}

export function PanelState({ panel }) {
  const { t } = useI18n();
  if (panel.data) return null;
  return panel.error ? <Action disabled={panel.busy} onClick={() => panel.run(panel.reload)}>{t("重新加载", "Reload")}</Action> : <p role="status" className="text-sm text-zinc-500">{t("正在加载设置…", "Loading settings…")}</p>;
}

export function usePanelData(path, initialData = null) {
  const [data, setData] = useState(initialData), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const running = useRef(false);
  const reload = useCallback(async () => { const r = await apiJson(path); setData(r); setError(""); return r; }, [path]);
  useEffect(() => { let disposed = false; apiJson(path).then((r) => { if (!disposed) setData(r); }).catch((e) => { if (!disposed) setError(e.message); }); return () => { disposed = true; }; }, [path]);
  const run = async (action) => {
    if (running.current) return null;
    running.current = true; setBusy(true); setError("");
    try { return await action(); } catch (e) { setError(e.message); return null; } finally { running.current = false; setBusy(false); }
  };
  return { data, setData, error, setError, busy, run, reload };
}

export function downloadText(name, text, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
