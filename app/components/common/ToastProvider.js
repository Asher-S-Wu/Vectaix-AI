"use client";
import { useI18n } from "@/lib/client/i18n";
import { createContext, useCallback, useContext, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, CheckCircle, Info, AlertTriangle, X } from "lucide-react";

const ToastContext = createContext(null);
const TYPES = { success: [CheckCircle, "text-emerald-600"], error: [AlertCircle, "text-red-500"], warning: [AlertTriangle, "text-amber-600"], info: [Info, "text-primary"] };
let nextId = 0;

function ToastItem({ toast, onDismiss }) {
  const { t, localizeMessage } = useI18n();
  const message = Array.isArray(toast.message)
    ? t(toast.message[0], toast.message[1], Object.fromEntries(Object.entries(toast.message[2] || {}).map(([k, v]) => [k, Array.isArray(v) ? t(...v) : ["error", "reason"].includes(k) ? localizeMessage(v) : v])))
    : localizeMessage(toast.message);
  const [Icon, cls] = TYPES[toast.type] || TYPES.info;
  return (
    <motion.div
      layout role={toast.type === "error" ? "alert" : "status"}
      initial={{ opacity: 0, y: -12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.98, transition: { duration: 0.16 } }}
      transition={{ type: "spring", stiffness: 460, damping: 34 }}
      className="pointer-events-auto flex max-w-[calc(100vw-2rem)] items-center gap-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] py-2 pl-3.5 pr-1.5 shadow-pop dark:bg-[var(--bg-secondary)] sm:max-w-md"
    >
      <Icon size={17} strokeWidth={1.8} className={`flex-shrink-0 ${cls}`} />
      <span className="toast-text line-clamp-2 break-words text-sm text-[var(--text-primary)]">{message}</span>
      <button type="button" onClick={() => onDismiss(toast.id)} aria-label={t("关闭提示", "Dismiss notification")} className="flex-shrink-0 rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--hover-wash)] hover:text-[var(--text-primary)]"><X size={14} /></button>
    </motion.div>
  );
}

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const dismiss = useCallback((id) => setToasts((prev) => prev.filter((item) => item.id !== id)), []);
  const add = useCallback((type, message, duration = 4000) => {
    const id = ++nextId;
    setToasts((prev) => [...prev.slice(-2), { id, type, message }]);
    if (duration > 0) setTimeout(() => setToasts((prev) => prev.filter((item) => item.id !== id)), duration);
    return id;
  }, []);
  const toast = { success: (m, d) => add("success", m, d), error: (m, d) => add("error", m, d), warning: (m, d) => add("warning", m, d), info: (m, d) => add("info", m, d), dismiss };
  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 top-0 z-[9999] flex flex-col items-center gap-2" style={{ paddingTop: "max(env(safe-area-inset-top, 12px), 12px)" }}>
        <AnimatePresence initial={false}>{toasts.map((item) => <ToastItem key={item.id} toast={item} onDismiss={dismiss} />)}</AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within a ToastProvider");
  return ctx;
}
