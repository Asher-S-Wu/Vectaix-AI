"use client";
import { useI18n } from "@/lib/client/i18n";
import { AlertTriangle, Loader2 } from "lucide-react";
import { useCallback, useId, useRef, useState } from "react";
import Modal from "./Modal";

export default function ConfirmModal({ open, onClose, onConfirm, title, message, confirmText, cancelText, danger = false }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const cancelRef = useRef(null), titleId = useId(), messageId = useId();
  const handleConfirm = useCallback(async () => { if (busy) return; setBusy(true); try { await onConfirm(); } finally { setBusy(false); } }, [busy, onConfirm]);
  return (
    <Modal open={open} onClose={onClose} disabled={busy} role={danger ? "alertdialog" : "dialog"} ariaLabelledBy={titleId} ariaDescribedBy={messageId} zIndex="z-[70]" backdropClass="bg-black/25 backdrop-blur-[2px] dark:bg-black/50" panelClass="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-6 shadow-pop dark:border-zinc-700" initialFocusRef={cancelRef}>
      <div className="flex items-start gap-3">
        {danger && <span aria-hidden="true" className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-red-200 text-red-500"><AlertTriangle size={17} strokeWidth={1.8} /></span>}
        <div className="min-w-0">
          <h2 id={titleId} className="text-base font-semibold text-zinc-800">{title ?? t("确认操作", "Confirm action")}</h2>
          <p id={messageId} className="mt-2 break-words text-sm leading-relaxed text-zinc-600">{message ?? t("确定要执行此操作吗？", "Continue with this action?")}</p>
        </div>
      </div>
      <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" ref={cancelRef} onClick={onClose} disabled={busy} className="min-h-10 rounded-xl border border-zinc-200 px-4 py-2 text-sm font-medium text-zinc-700 transition-colors hover:border-zinc-300 hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700">{cancelText ?? t("取消", "Cancel")}</button>
        <button type="button" onClick={handleConfirm} disabled={busy} className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition-colors disabled:cursor-wait disabled:opacity-60 ${danger ? "bg-red-600 text-white hover:bg-red-700" : "btn-primary"}`}>{busy && <Loader2 size={15} className="animate-spin motion-reduce:animate-none" />}{confirmText ?? t("确定", "Confirm")}</button>
      </div>
    </Modal>
  );
}
