"use client";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]';

export default function Modal({
  open, onClose, disabled = false, lockScroll = false, role = "dialog",
  ariaLabel, ariaLabelledBy, ariaDescribedBy, zIndex = "z-[60]",
  backdropClass = "bg-black/40", panelClass = "rounded-2xl border border-zinc-200 bg-white shadow-pop dark:border-zinc-700",
  containerClass = "p-4", initialFocusRef, onEscape, children,
}) {
  const dialogRef = useRef(null);
  useEffect(() => {
    if (!open) return;
    const prevFocus = document.activeElement, prevOverflow = lockScroll ? document.body.style.overflow : null;
    if (lockScroll) document.body.style.overflow = "hidden";
    (initialFocusRef?.current || dialogRef.current)?.focus();
    return () => {
      if (lockScroll) document.body.style.overflow = prevOverflow;
      if (prevFocus instanceof HTMLElement && prevFocus.isConnected) prevFocus.focus();
    };
  }, [open, lockScroll, initialFocusRef]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (disabled) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); (onEscape || onClose)?.(); }
      else if (e.key === "Tab" && dialogRef.current) {
        const items = [...dialogRef.current.querySelectorAll(FOCUSABLE)], first = items[0], last = items.at(-1);
        if (!first) { e.preventDefault(); return; }
        if (e.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && (document.activeElement === last || document.activeElement === dialogRef.current)) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, disabled, onClose, onEscape]);
  if (typeof document === "undefined") return null;
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }} className={`fixed inset-0 ${zIndex} flex items-center justify-center ${containerClass}`} onClick={() => { if (!disabled) onClose?.(); }} role={role} aria-modal="true" aria-label={ariaLabel} aria-labelledby={ariaLabelledBy} aria-describedby={ariaDescribedBy}>
          <div className={`absolute inset-0 ${backdropClass}`} />
          <motion.div ref={dialogRef} tabIndex={-1} initial={{ scale: 0.96, opacity: 0, y: 6 }} animate={{ scale: 1, opacity: 1, y: 0 }} exit={{ scale: 0.97, opacity: 0, y: 4, transition: { duration: 0.14 } }} transition={{ duration: 0.18 }} onClick={(e) => e.stopPropagation()} className={`relative outline-none ${panelClass}`}>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
