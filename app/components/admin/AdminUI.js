"use client";
import { cloneElement, useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useI18n } from "@/lib/client/i18n";
import { apiJson } from "@/lib/client/apiClient";

export const AdminHeader = ({ title, description }) => (
  <header className="mb-[26px]">
    <h1 className="text-xl font-semibold leading-[1.35] tracking-[-0.015em]">{title}</h1>
    <p className="mt-2.5 max-w-[640px] text-sm leading-[1.9] text-[var(--text-muted)]">{description}</p>
  </header>
);

export const AdminSubheader = ({ title, description, suffix }) => (
  <div className="mb-5">
    <h2 className="text-base font-semibold">{title}{suffix}</h2>
    <p className="mt-1.5 text-xs leading-[1.8] text-[var(--text-muted)]">{description}</p>
  </div>
);

export function AdminConfigSection({ title, description, summary, icon: Icon, defaultOpen = false, children }) {
  const titleId = useId();
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details className="admin-config-section" open={open} onToggle={(e) => setOpen(e.currentTarget.open)} onInvalid={(e) => { e.currentTarget.open = true; setOpen(true); }}>
      <summary className="admin-config-trigger" aria-labelledby={titleId}>
        <Icon size={20} className="admin-config-icon" aria-hidden="true" />
        <div className="admin-config-heading"><h2 id={titleId}>{title}</h2><p>{description}</p></div>
        <span className="admin-config-preview">{summary}</span>
        <ChevronDown size={18} className="admin-config-chevron" aria-hidden="true" />
      </summary>
      <div className="admin-config-content">{children}</div>
    </details>
  );
}

export function AdminField({ label, hint, children, ...props }) {
  const id = useId();
  const inputProps = { id, ...(hint ? { "aria-describedby": `${id}-hint` } : {}) };
  return (
    <div className="admin-field">
      <label htmlFor={id}>{label}</label>
      {children ? cloneElement(children, inputProps) : <input {...inputProps} {...props} />}
      {hint && <small id={`${id}-hint`}>{hint}</small>}
    </div>
  );
}

export function AdminNotice({ error, notice }) {
  const { t, localizeMessage, formatNumber } = useI18n();
  const msg = (v) => (Array.isArray(v) ? t(v[0], v[1], Object.fromEntries(Object.entries(v[2] || {}).map(([k, item]) => [k, typeof item === "number" ? formatNumber(item) : item]))) : localizeMessage(v));
  return (
    <>
      {error && <p role="alert" className="my-3 mb-5 rounded-[9px] bg-[#fff2f2] px-[15px] py-3 text-[13px] leading-[1.8] text-[#b43d3d] dark:bg-red-900/20 dark:text-red-300">{msg(error)}</p>}
      {notice && <p role="status" className="my-3 mb-5 rounded-[9px] bg-[var(--primary-soft)] px-[15px] py-3 text-[13px] leading-[1.8] text-[var(--primary)]">{msg(notice)}</p>}
    </>
  );
}

export const adminRequest = (url, options) => apiJson(url, { cache: "no-store", ...options });
