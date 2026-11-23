"use client";

import { useI18n } from "@/lib/client/i18n";
import { createContext, useCallback, useContext, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, CheckCircle, Info, AlertTriangle, X } from "lucide-react";

const ToastContext = createContext(null);

const TOAST_TYPES = {
  success: { icon: CheckCircle, iconColor: "text-emerald-600" },
  error: { icon: AlertCircle, iconColor: "text-red-500" },
  warning: { icon: AlertTriangle, iconColor: "text-amber-600" },
  info: { icon: Info, iconColor: "text-primary" },
};

const DEFAULT_DURATION = 4000;
const MAX_TOASTS = 3;

let toastIdCounter = 0;

function ToastItem({ toast, onDismiss }) {
  const { t, localizeMessage } = useI18n();
  const message = Array.isArray(toast.message)
    ? t(toast.message[0], toast.message[1], Object.fromEntries(Object.entries(toast.message[2] || {}).map(([key, value]) => [key, Array.isArray(value) ? t(...value) : ['error', 'reason'].includes(key) ? localizeMessage(value) : value])))
    : localizeMessage(toast.message);
  const config = TOAST_TYPES[toast.type] || TOAST_TYPES.info;
  const Icon = config.icon;

  return (
    <motion.div
      layout
      role={toast.type === "error" ? "alert" : "status"}
      initial={{ opacity: 0, y: -12, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -6, scale: 0.98, transition: { duration: 0.16 } }}
      transition={{ type: "spring", stiffness: 460, damping: 34 }}
      className="toast pointer-events-auto flex items-center gap-2.5 rounded-xl border py-2 pl-3.5 pr-1.5 max-w-[calc(100vw-2rem)] sm:max-w-md"
    >
      <Icon size={17} strokeWidth={1.8} className={`flex-shrink-0 ${config.iconColor}`} />
      <span className="toast-text text-sm break-words line-clamp-2">
        {message}
      </span>
      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        aria-label={t("关闭提示", "Dismiss notification")}
        className="toast-close flex-shrink-0 rounded-lg p-1.5"
      >
        <X size={14} />
      </button>
    </motion.div>
  );
}

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const dismiss = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const addToast = useCallback((type, message, duration = DEFAULT_DURATION) => {
    const id = ++toastIdCounter;
    const newToast = { id, type, message, duration };

    setToasts((prev) => {
      const trimmed = prev.slice(-(MAX_TOASTS - 1));
      return [...trimmed, newToast];
    });

    if (duration > 0) {
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, duration);
    }

    return id;
  }, []);

  const toast = {
    success: (message, duration) => addToast("success", message, duration),
    error: (message, duration) => addToast("error", message, duration),
    warning: (message, duration) => addToast("warning", message, duration),
    info: (message, duration) => addToast("info", message, duration),
    dismiss,
  };

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div
        className="fixed z-[9999] top-0 left-0 right-0 flex flex-col items-center gap-2 pointer-events-none"
        style={{ paddingTop: "max(env(safe-area-inset-top, 12px), 12px)" }}
      >
        <AnimatePresence initial={false}>
          {toasts.map((t) => <ToastItem key={t.id} toast={t} onDismiss={dismiss} />)}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within a ToastProvider");
  }
  return ctx;
}
