"use client";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import { useI18n } from "@/lib/client/i18n";

const PANEL_MAX_HEIGHT = 240;

export default function Select({ id, value: controlledValue, defaultValue = "", name, required = false, className, onChange, options, disabled = false, size = "md", ariaLabel, "aria-describedby": ariaDescribedBy }) {
  const { t } = useI18n();
  const listboxId = useId();
  const triggerRef = useRef(null), inputRef = useRef(null), panelRef = useRef(null);
  const [localValue, setLocalValue] = useState(defaultValue), [open, setOpen] = useState(false), [pos, setPos] = useState(null);
  const value = controlledValue === undefined ? localValue : controlledValue;
  const selected = options.find((o) => o.id === value) || null;
  useEffect(() => { inputRef.current?.setCustomValidity(required && (!selected || value === "") ? t("请选择一项", "Choose an option") : ""); }, [required, selected, value, t]);
  useEffect(() => {
    const form = inputRef.current?.form, reset = () => { setLocalValue(defaultValue); setOpen(false); };
    form?.addEventListener("reset", reset);
    return () => form?.removeEventListener("reset", reset);
  }, [defaultValue]);
  const positionPanel = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const below = window.innerHeight - rect.bottom - 8, above = rect.top - 8, bottom = below >= Math.min(PANEL_MAX_HEIGHT, 180) || below >= above;
    setPos({
      container: triggerRef.current.closest("dialog") || document.body, left: rect.left, width: rect.width, bottom,
      maxHeight: Math.min(PANEL_MAX_HEIGHT, (bottom ? below : above) - 6),
      ...(bottom ? { top: rect.bottom + 6 } : { bottomPx: window.innerHeight - rect.top + 6 }),
    });
  }, []);
  const openPanel = () => { if (!disabled) { positionPanel(); setOpen(true); } };
  useLayoutEffect(() => {
    if (!open) return;
    (panelRef.current?.querySelector('[aria-selected="true"]:not([disabled])') || panelRef.current?.querySelector('[role="option"]:not([disabled])'))?.focus({ preventScroll: true });
    const onDown = (e) => { if (!triggerRef.current?.contains(e.target) && !panelRef.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); triggerRef.current?.focus(); } };
    const onScroll = (e) => {
      if (panelRef.current?.contains(e.target)) return;
      const r = triggerRef.current?.getBoundingClientRect();
      if (!r || r.bottom <= 0 || r.top >= window.innerHeight) setOpen(false); else positionPanel();
    };
    const onResize = () => setOpen(false);
    const listeners = [[document, "pointerdown", onDown], [window, "keydown", onKey, true], [window, "scroll", onScroll, true], [window, "resize", onResize]];
    listeners.forEach(([target, ev, fn, cap]) => target.addEventListener(ev, fn, cap));
    return () => listeners.forEach(([target, ev, fn, cap]) => target.removeEventListener(ev, fn, cap));
  }, [open, positionPanel]);
  const handlePanelKeyDown = (e) => {
    if (e.key === "Tab") { triggerRef.current?.focus(); setOpen(false); return; }
    if (!["ArrowDown", "ArrowUp", "Home", "End", "Enter", " "].includes(e.key)) return;
    e.preventDefault();
    const btns = [...(panelRef.current?.querySelectorAll('[role="option"]:not([disabled])') || [])];
    if (!btns.length) return;
    if (e.key === "Enter" || e.key === " ") { document.activeElement?.click(); return; }
    const idx = btns.indexOf(document.activeElement);
    btns[e.key === "Home" ? 0 : e.key === "End" ? btns.length - 1 : e.key === "ArrowDown" ? (idx < 0 ? 0 : (idx + 1) % btns.length) : (idx <= 0 ? btns.length - 1 : idx - 1)]?.focus();
  };
  const sizeClass = size === "lg" ? "h-11" : size === "sm" ? "h-9" : "h-10";
  const triggerCls = className || `${sizeClass} w-full rounded-xl border bg-white px-3 text-sm dark:bg-zinc-900 ${open ? "border-primary dark:border-primary" : "border-zinc-200 hover:border-zinc-300 dark:border-zinc-700 dark:hover:border-zinc-600"}`;
  return (
    <>
      {(name || required) && <input ref={inputRef} name={name} value={value} readOnly={!required} onChange={() => {}} required={required} disabled={disabled} tabIndex={-1} aria-hidden="true" className="sr-only" type="text" onInvalid={(e) => { e.preventDefault(); triggerRef.current?.focus(); openPanel(); }} />}
      <button
        ref={triggerRef} id={id} type="button" disabled={disabled} aria-haspopup="listbox" aria-expanded={open}
        aria-controls={open ? listboxId : undefined} aria-label={ariaLabel} aria-describedby={ariaDescribedBy}
        onClick={() => (open ? setOpen(false) : openPanel())}
        onKeyDown={(e) => { if (!disabled && ["Enter", " ", "ArrowDown", "ArrowUp"].includes(e.key)) { e.preventDefault(); if (!open) openPanel(); } }}
        className={`focus-ring flex items-center justify-between gap-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${triggerCls}`}
      >
        <span className="truncate">{selected?.label ?? t("请选择", "Select")}</span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-zinc-400 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />
      </button>
      {open && pos && createPortal(
        <ul
          ref={panelRef} id={listboxId} role="listbox" aria-label={ariaLabel} onKeyDown={handlePanelKeyDown}
          style={{ position: "fixed", left: pos.left, width: pos.width, maxHeight: pos.maxHeight, "--pop-origin": pos.bottom ? "top" : "bottom", ...(pos.bottom ? { top: pos.top } : { bottom: pos.bottomPx }) }}
          className="pop-in fade-scrollbar z-[80] overflow-y-auto overscroll-contain rounded-xl border border-zinc-200 bg-white p-1 shadow-pop dark:border-zinc-700 dark:bg-zinc-900"
        >
          {options.map((opt, idx) => {
            const isSel = opt.id === value;
            return (
              <li key={String(opt.id) || `option-${idx}`} role="presentation">
                <button
                  type="button" role="option" aria-selected={isSel} disabled={Boolean(opt.disabled)} tabIndex={-1}
                  onClick={() => { setLocalValue(opt.id); onChange?.(opt.id); setOpen(false); triggerRef.current?.focus(); }}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${isSel ? "font-medium text-primary" : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"}`}
                ><span className="truncate">{opt.label}</span>{isSel && <Check className="h-4 w-4 shrink-0" />}</button>
              </li>
            );
          })}
        </ul>,
        pos.container,
      )}
    </>
  );
}
