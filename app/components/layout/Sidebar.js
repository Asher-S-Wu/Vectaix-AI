"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import NextImage from "next/image";
import { FolderInput, LogOut, MoreHorizontal, Pencil, Pin, PinOff, Settings2, SquarePen, Trash2, X } from "lucide-react";
import { useI18n } from "@/lib/client/i18n";
import Select from "@/app/components/common/Select";
import ConfirmModal from "../modals/ConfirmModal";
import BrandMark from "../common/BrandMark";
import Link from "./NavigationMotion";
import WorkspaceSwitch from "./WorkspaceSwitch";

const MENU_WIDTH = 176;

function ConversationMenu({ anchor, position, pinned, onClose, onPin, onRename, onMove, onDelete }) {
  const { t } = useI18n(), menuRef = useRef(null);
  useEffect(() => {
    menuRef.current?.querySelector("button")?.focus({ preventScroll: true });
    const close = () => onClose(false);
    const onDown = (e) => { if (!menuRef.current?.contains(e.target) && !anchor.contains(e.target)) close(); };
    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(true); return; }
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
      e.preventDefault();
      const items = [...menuRef.current.querySelectorAll("button")], idx = items.indexOf(document.activeElement);
      items[e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : e.key === "ArrowDown" ? (idx + 1) % items.length : (idx - 1 + items.length) % items.length]?.focus();
    };
    const listeners = [[document, "pointerdown", onDown], [document, "keydown", onKey], [window, "resize", close], [window, "scroll", close, true]];
    listeners.forEach(([target, ev, fn, cap]) => target.addEventListener(ev, fn, cap));
    return () => listeners.forEach(([target, ev, fn, cap]) => target.removeEventListener(ev, fn, cap));
  }, [anchor, onClose]);
  const item = "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-zinc-700 transition-colors hover:bg-zinc-100 focus-visible:bg-zinc-100 focus-visible:outline-none dark:text-zinc-200";
  return createPortal(
    <div ref={menuRef} role="menu" aria-label={t("对话操作", "Chat actions")} style={{ position: "fixed", width: MENU_WIDTH, "--pop-origin": position.top === undefined ? "bottom right" : "top right", ...position }} className="pop-in z-[60] rounded-xl border border-zinc-200 bg-white p-1 shadow-pop dark:border-zinc-700">
      <button type="button" role="menuitem" className={item} onClick={onPin}>{pinned ? <PinOff size={15} /> : <Pin size={15} />}{pinned ? t("取消置顶", "Unpin") : t("置顶", "Pin")}</button>
      <button type="button" role="menuitem" className={item} onClick={onRename}><Pencil size={15} />{t("重命名", "Rename")}</button>
      <button type="button" role="menuitem" className={item} onClick={onMove}><FolderInput size={15} />{t("移动到项目", "Move to project")}</button>
      <button type="button" role="menuitem" className={`${item} text-red-600 hover:bg-red-50 focus-visible:bg-red-50 dark:text-red-300`} onClick={onDelete}><Trash2 size={15} />{t("删除", "Delete")}</button>
    </div>,
    document.body,
  );
}

export default function Sidebar({
  projects = [], activeProjectId = "all", onSelectProject, onManageProjects, onMoveConversation,
  isOpen, conversations, conversationsReady = true, conversationsError = false, onRetryConversations,
  currentConversationId, user, avatar, nickname, profileReady,
  onStartNewChat, onLoadConversation, onDeleteConversation, onRenameConversation, onOpenProfile, onLogout, onClose, onTogglePinConversation,
}) {
  const { t } = useI18n();
  const [deleteTarget, setDeleteTarget] = useState(null), [editing, setEditing] = useState(null), [menu, setMenu] = useState(null), [movingId, setMovingId] = useState(null);
  const editInputRef = useRef(null), editCancelledRef = useRef(false), menuRef = useRef(null);
  const displayName = nickname || user?.name || user?.email?.split("@")[0] || "";
  useEffect(() => { if (editing?.id) { editInputRef.current?.focus(); editInputRef.current?.select(); } }, [editing?.id]);
  useEffect(() => { menuRef.current = menu; }, [menu]);

  const closeMenu = useCallback((restoreFocus) => {
    const anchor = menuRef.current?.anchor;
    setMenu(null);
    if (restoreFocus && anchor?.isConnected) anchor.focus();
  }, []);
  const finishEdit = () => {
    const trimmed = editing?.title.trim();
    if (!editCancelledRef.current && trimmed && trimmed !== conversations.find((c) => c._id === editing.id)?.title) onRenameConversation(editing.id, trimmed);
    editCancelledRef.current = false; setEditing(null);
  };
  const toggleConvMenu = (conv, anchor) => {
    const r = anchor.getBoundingClientRect(), below = window.innerHeight - r.bottom >= 192;
    const position = { left: Math.max(8, r.right - MENU_WIDTH), ...(below ? { top: r.bottom + 4 } : { bottom: window.innerHeight - r.top + 4 }) };
    setMenu((cur) => (cur?.id === conv._id ? null : { id: conv._id, anchor, position }));
  };
  const menuConv = menu ? conversations.find((c) => c._id === menu.id) : null;
  const projectOpts = [{ id: "", label: t("未归类", "Uncategorized") }, ...projects.map((p) => ({ id: p._id, label: p.name }))];

  return (
    <>
      <div className={`agent-sidebar workspace-sidebar fixed z-50 flex h-full w-64 max-w-[85vw] transform-gpu flex-col border-r border-zinc-200 transition-[transform,visibility] duration-300 ease-out will-change-transform md:relative md:z-40 md:border-r-0 ${isOpen ? "translate-x-0" : "-translate-x-full max-md:invisible md:translate-x-0"}`}>
        <div className="flex items-center px-4 pb-3 pt-4">
          <div className="brand-lockup"><BrandMark size={26} /><span>Vectaix AI</span></div>
          <button onClick={onClose} type="button" aria-label={t("关闭对话列表", "Close chat list")} className="hover-wash -my-1 ml-auto rounded-lg p-2 text-zinc-500 transition-colors md:hidden"><X size={20} /></button>
        </div>
        <div className="px-3 pb-3"><WorkspaceSwitch active="agent" onNavigate={onClose} /></div>
        <div className="flex flex-col gap-0.5 px-3 pb-3">
          <button onClick={onStartNewChat} type="button" className="new-task"><SquarePen size={16} />{t("新任务", "New task")}</button>
          {user?.isAdmin && <Link href="/settings?section=admin" onNavigate={onClose} className="hover-wash mt-1 flex min-h-10 items-center gap-2.5 rounded-[10px] px-3 text-sm text-zinc-600 hover:text-zinc-900"><Settings2 size={16} className="text-zinc-500" />{t("管理后台", "Admin")}</Link>}
        </div>
        <div className="px-3 pb-3">
          <div className="flex items-center justify-between pr-1">
            <span className="sidebar-label">{t("项目", "Projects")}</span>
            <button type="button" onClick={onManageProjects} className="hover-wash -mt-1.5 rounded-md px-1.5 py-1 text-xs text-zinc-500 hover:text-zinc-900">{t("管理项目", "Manage projects")}</button>
          </div>
          <Select ariaLabel={t("筛选项目对话", "Filter chats by project")} value={activeProjectId === null ? "" : activeProjectId} onChange={(v) => onSelectProject(v === "" ? null : v)} options={[{ id: "all", label: t("全部对话", "All chats") }, ...projectOpts]} />
        </div>
        <p aria-hidden="true" className="sidebar-label ml-3">{t("对话", "Chats")}</p>
        <nav aria-label={t("对话列表", "Chats")} className="fade-scrollbar flex-1 space-y-0.5 overflow-y-auto px-3 pb-3">
          {!conversationsReady ? (
            <div className="space-y-1 pt-1" aria-hidden="true">{[0, 1, 2].map((i) => <div key={i} className="flex items-center px-3 py-3"><div className="h-4 animate-pulse rounded bg-zinc-200" style={{ width: `${72 - i * 14}%` }} /></div>)}</div>
          ) : conversationsError ? (
            <div className="flex flex-col items-center justify-center gap-3 px-6 py-10 text-center">
              <p className="text-sm text-zinc-500">{t("对话列表加载失败", "Could not load chats")}</p>
              <button type="button" onClick={onRetryConversations} className="rounded-xl border border-primary/30 px-4 py-2 text-xs font-medium text-primary hover:bg-primary/5">{t("重新加载", "Reload")}</button>
            </div>
          ) : !conversations.length ? (
            <div className="px-4 py-10 text-center"><p className="text-sm font-medium text-zinc-600">{t("还没有对话", "No chats yet")}</p><p className="mt-1.5 text-xs leading-relaxed text-zinc-500">{t("在右侧输入需求，对话会保存在这里。", "Describe a task to start. Your chats are saved here.")}</p></div>
          ) : conversations.map((conv) => {
            const active = currentConversationId === conv._id, menuOpen = menu?.id === conv._id;
            return (
              <div key={conv._id} data-active={active || undefined} className="conv-item group">
                {editing?.id === conv._id ? (
                  <div className="p-1.5">
                    <input
                      ref={editInputRef} type="text" value={editing.title} aria-label={t("重命名对话", "Rename chat")}
                      onChange={(e) => setEditing((cur) => ({ ...cur, title: e.target.value }))}
                      onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === "Enter") { e.preventDefault(); finishEdit(); } else if (e.key === "Escape") { e.preventDefault(); editCancelledRef.current = true; e.currentTarget.blur(); } }}
                      onBlur={finishEdit} className="w-full rounded-lg border border-primary bg-white px-2 py-1.5 text-sm focus:outline-none dark:bg-zinc-900"
                    />
                  </div>
                ) : <>
                  <button type="button" onClick={() => onLoadConversation(conv._id)} aria-current={active ? "page" : undefined} className={`flex min-h-10 w-full items-center gap-2 rounded-[10px] py-2 pl-3 pr-11 text-left text-sm transition-colors ${active ? "font-medium text-zinc-900" : "text-zinc-600"}`}>
                    {conv.pinned && <Pin size={13} className="shrink-0 text-primary" fill="currentColor" aria-hidden="true" />}<span className="truncate">{conv.title}</span>
                  </button>
                  <button
                    type="button" onClick={(e) => toggleConvMenu(conv, e.currentTarget)} aria-haspopup="menu" aria-expanded={menuOpen}
                    aria-label={t("“{title}”的操作", "Actions for “{title}”", { title: conv.title })}
                    className={`hover-wash absolute right-1.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-zinc-500 transition-opacity hover:text-zinc-800 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 ${menuOpen || active ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}
                  ><MoreHorizontal size={16} /></button>
                  {movingId === conv._id && <div className="px-3 pb-3"><Select ariaLabel={t("对话所属项目", "Chat project")} size="sm" value={conv.projectId || ""} onChange={async (v) => { await onMoveConversation(conv._id, v || null); setMovingId(null); }} options={projectOpts} /></div>}
                </>}
              </div>
            );
          })}
        </nav>
        <div className="p-3">
          {profileReady ? (
            <div className="flex items-center gap-1">
              <button onClick={onOpenProfile} type="button" aria-label={t("设置", "Settings")} className="hover-wash flex min-w-0 flex-1 items-center gap-3 rounded-xl p-2 text-left transition-colors">
                {avatar ? <NextImage src={avatar} alt="" width={36} height={36} unoptimized className="h-9 w-9 shrink-0 rounded-full object-cover" /> : <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-semibold text-primary">{displayName.slice(0, 1).toUpperCase()}</span>}
                <span className="flex min-w-0 flex-col"><span className="truncate text-sm font-medium text-zinc-800">{displayName}</span><span className="truncate text-xs text-zinc-500">{t("设置", "Settings")}</span></span>
              </button>
              <button type="button" onClick={onLogout} className="icon-button p-2.5 hover:!bg-red-50 hover:!text-red-500" title={t("退出登录", "Sign out")} aria-label={t("退出登录", "Sign out")}><LogOut size={18} /></button>
            </div>
          ) : <div className="flex items-center gap-3 p-2" aria-hidden="true"><div className="h-9 w-9 shrink-0 animate-pulse rounded-xl bg-zinc-200" /><div className="h-4 w-24 animate-pulse rounded bg-zinc-200" /></div>}
        </div>
      </div>
      {menu && menuConv && (
        <ConversationMenu
          anchor={menu.anchor} position={menu.position} pinned={Boolean(menuConv.pinned)} onClose={closeMenu}
          onPin={() => { closeMenu(true); onTogglePinConversation(menuConv._id, !menuConv.pinned); }}
          onRename={() => { closeMenu(false); editCancelledRef.current = false; setEditing({ id: menuConv._id, title: menuConv.title }); }}
          onMove={() => { closeMenu(false); setMovingId((id) => (id === menuConv._id ? null : menuConv._id)); }}
          onDelete={() => { closeMenu(false); setDeleteTarget(menuConv); }}
        />
      )}
      <ConfirmModal open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} danger confirmText={t("删除", "Delete")} onConfirm={async () => { try { if (deleteTarget) await onDeleteConversation(deleteTarget._id); } finally { setDeleteTarget(null); } }} title={t("删除对话", "Delete chat")} message={t("删除“{title}”？此操作无法撤销。", "Delete “{title}”? This action is permanent.", { title: deleteTarget?.title || "" })} />
    </>
  );
}
