"use client";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { Copy, KeyRound, RefreshCw, Search, Trash2, Users, X } from "lucide-react";
import { useI18n } from "@/lib/client/i18n";
import { apiJson } from "@/lib/client/apiClient";
import { useToast } from "../common/ToastProvider";
import Modal from "../modals/Modal";
import ConfirmModal from "../modals/ConfirmModal";

export default function UserManagementModal({ open, onClose }) {
  const { t, formatDate, formatNumber } = useI18n(), toast = useToast();
  const [state, setState] = useState({ users: [], total: 0, page: 1, totalPages: 1 });
  const [search, setSearch] = useState(""), [loading, setLoading] = useState(false), [actionLoading, setActionLoading] = useState(null);
  const [resetResult, setResetResult] = useState(null), [confirm, setConfirm] = useState(null);
  const searchTimer = useRef(null), reqRef = useRef(null);

  const fetchUsers = useCallback(async (p = 1, q = "") => {
    reqRef.current?.abort();
    const c = new AbortController(); reqRef.current = c; setLoading(true);
    try {
      const data = await apiJson(`/api/admin/users?${new URLSearchParams({ page: String(p), ...(q ? { search: q } : {}) })}`, { signal: c.signal });
      if (!c.signal.aborted) setState({ users: data.users || [], total: data.total || 0, page: data.page || 1, totalPages: data.totalPages || 1 });
    } catch (e) { if (!c.signal.aborted) toast.error(e?.message || ["加载用户列表失败", "Could not load users"]); }
    finally { if (!c.signal.aborted) setLoading(false); }
  }, [toast]);
  const init = useEffectEvent(() => { setSearch(""); setResetResult(null); fetchUsers(1, ""); });
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(init, 0);
    return () => { clearTimeout(timer); clearTimeout(searchTimer.current); reqRef.current?.abort(); };
  }, [open]);

  const onSearchChange = (val) => { setSearch(val); clearTimeout(searchTimer.current); searchTimer.current = setTimeout(() => fetchUsers(1, val.trim()), 400); };
  const runUserAction = async (user, kind) => {
    setActionLoading(user.id);
    try {
      if (kind === "reset") {
        const data = await apiJson(`/api/admin/users/${user.id}`, { method: "PATCH", body: { action: "reset-password" } });
        setResetResult({ email: user.email, password: data.newPassword }); toast.success(["密码已重置", "Password reset"]);
      } else {
        await apiJson(`/api/admin/users/${user.id}`, { method: "DELETE" });
        toast.success(["用户已删除", "User deleted"]);
        if (resetResult?.email === user.email) setResetResult(null);
        await fetchUsers(state.users.length === 1 && state.page > 1 ? state.page - 1 : state.page, search.trim());
      }
    } catch (e) { toast.error(e?.message || (kind === "reset" ? ["重置密码失败", "Could not reset the password"] : ["删除用户失败", "Could not delete the user"])); }
    finally { setActionLoading(null); setConfirm(null); }
  };
  const copyPassword = async (text) => { try { await navigator.clipboard.writeText(text); toast.success(["已复制到剪贴板", "Copied to clipboard"]); } catch { toast.error(["复制失败", "Could not copy"]); } };
  const busy = Boolean(actionLoading) || Boolean(confirm);

  return (
    <>
      <Modal open={open} onClose={onClose} disabled={busy} lockScroll ariaLabel={t("用户管理", "User management")} panelClass="flex max-h-[85dvh] w-full max-w-2xl flex-col rounded-2xl border border-zinc-200 bg-white shadow-pop dark:border-zinc-700">
        <div className="flex items-center justify-between gap-3 border-b border-zinc-100 p-5 pb-4 sm:p-6 sm:pb-4">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"><Users size={18} className="text-zinc-600" /><h2 className="text-lg font-semibold text-zinc-900">{t("用户管理", "User management")}</h2><span className="text-xs text-zinc-500">{t("共 {count} 位用户", "{count} users", { count: formatNumber(state.total) })}</span></div>
          <button type="button" onClick={onClose} disabled={busy} aria-label={t("关闭", "Close")} className="shrink-0 rounded-lg p-1.5 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-50"><X size={20} /></button>
        </div>
        <div className="px-5 pb-2 pt-4 sm:px-6">
          <div className="relative"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" /><input type="text" aria-label={t("搜索邮箱", "Search by email")} placeholder={t("搜索邮箱…", "Search by email…")} value={search} onChange={(e) => onSearchChange(e.target.value)} className="w-full rounded-lg border border-zinc-200 bg-zinc-50 py-2 pl-9 pr-3 text-sm text-zinc-800 transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20" /></div>
        </div>
        {resetResult && (
          <div className="px-5 pt-1 sm:px-6">
            <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/10 p-3">
              <div className="min-w-0 break-all text-sm text-zinc-800"><span className="font-medium">{t("{email} 的新密码：", "New password for {email}:", { email: resetResult.email })}</span><code className="ml-1 select-all rounded bg-white px-2 py-0.5 font-mono text-zinc-900">{resetResult.password}</code></div>
              <div className="flex items-center gap-1">
                <button type="button" onClick={() => copyPassword(resetResult.password)} className="rounded-md p-1.5 text-primary hover:bg-primary/10" title={t("复制密码", "Copy password")} aria-label={t("复制密码", "Copy password")}><Copy size={14} /></button>
                <button type="button" onClick={() => setResetResult(null)} className="rounded-md p-1.5 text-primary hover:bg-primary/10" title={t("隐藏新密码", "Hide new password")} aria-label={t("隐藏新密码", "Hide new password")}><X size={14} /></button>
              </div>
            </div>
          </div>
        )}
        <div className="fade-scrollbar flex-1 overflow-y-auto px-5 py-3 sm:px-6">
          {loading ? <div className="flex items-center justify-center py-12"><RefreshCw size={20} className="animate-spin text-zinc-400 motion-reduce:animate-none" aria-label={t("加载中", "Loading")} /></div>
            : !state.users.length ? <div className="py-12 text-center text-sm text-zinc-500">{search ? t("没有找到匹配的用户", "No matching users") : t("暂无用户", "No users yet")}</div>
            : <div className="space-y-2">{state.users.map((u) => (
              <div key={u.id} className="flex flex-col gap-2 rounded-xl border border-zinc-100 bg-zinc-50 p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-2"><div className="truncate text-sm font-medium text-zinc-800">{u.email}</div><span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${u.isAdmin ? "bg-primary/10 text-primary" : "bg-zinc-200 text-zinc-600"}`}>{u.isAdmin ? t("超级管理员", "Super admin") : t("普通用户", "User")}</span></div>
                  <div className="mt-0.5 text-xs text-zinc-500">{t("{date} 注册，{count} 个对话", "Joined {date}, {count} chats", { date: u.createdAt ? formatDate(u.createdAt) : "—", count: formatNumber(u.conversationCount) })}</div>
                </div>
                {!u.isAdmin && (
                  <div className="flex w-full flex-wrap items-center justify-end gap-1 sm:ml-3 sm:w-auto">
                    <button type="button" onClick={() => setConfirm({ kind: "reset", user: u })} disabled={actionLoading !== null} className="rounded-lg p-2 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-50" title={t("重置密码", "Reset password")} aria-label={t("重置密码", "Reset password")}><KeyRound size={15} /></button>
                    <button type="button" onClick={() => setConfirm({ kind: "delete", user: u })} disabled={actionLoading !== null} className="rounded-lg p-2 text-zinc-500 transition-colors hover:bg-red-50 hover:text-red-500 disabled:opacity-50" title={t("删除用户", "Delete user")} aria-label={t("删除用户", "Delete user")}><Trash2 size={15} /></button>
                  </div>
                )}
              </div>
            ))}</div>}
        </div>
        {state.totalPages > 1 && (
          <div className="flex items-center justify-center gap-2 border-t border-zinc-100 px-6 py-3">
            <button type="button" onClick={() => fetchUsers(state.page - 1, search.trim())} disabled={state.page <= 1 || loading} className="rounded-lg bg-zinc-100 px-3 py-1.5 text-xs text-zinc-600 transition-colors hover:bg-zinc-200 disabled:opacity-40">{t("上一页", "Previous")}</button>
            <span className="text-xs text-zinc-500">{formatNumber(state.page)} / {formatNumber(state.totalPages)}</span>
            <button type="button" onClick={() => fetchUsers(state.page + 1, search.trim())} disabled={state.page >= state.totalPages || loading} className="rounded-lg bg-zinc-100 px-3 py-1.5 text-xs text-zinc-600 transition-colors hover:bg-zinc-200 disabled:opacity-40">{t("下一页", "Next")}</button>
          </div>
        )}
      </Modal>
      <ConfirmModal
        open={Boolean(confirm)} onClose={() => setConfirm(null)} onConfirm={() => confirm && runUserAction(confirm.user, confirm.kind)}
        title={confirm?.kind === "delete" ? t("删除用户", "Delete user") : t("重置密码", "Reset password")}
        message={confirm?.kind === "delete" ? t("确定删除 {email}？该用户的对话、设置和文件将永久删除。", "Delete {email}? Their chats, settings, and files will be permanently deleted.", { email: confirm.user.email }) : t("确定重置 {email} 的密码？重置后会生成一个随机密码。", "Reset the password for {email}? A new random password will be generated.", { email: confirm?.user?.email || "" })}
        confirmText={confirm?.kind === "delete" ? t("删除", "Delete") : t("确认", "Confirm")} danger={confirm?.kind === "delete"}
      />
    </>
  );
}
