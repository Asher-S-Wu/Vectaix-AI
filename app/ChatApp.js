"use client";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { BarChart3, ChevronDown, Compass, FolderOpen, Menu, Sparkles, SquarePen } from "lucide-react";
import { useI18n } from "@/lib/client/i18n";
import { animateChange, NavigationScope, useMotionNavigation } from "./components/layout/NavigationMotion";
import SettingsCenter from "./components/settings/SettingsCenter";
import ChatResourcesPanel from "./components/chat/ChatResourcesPanel";
import ProjectManager from "./components/chat/ProjectManager";
import Composer from "./components/chat/Composer";
import MessageList from "./components/message/MessageList";
import Sidebar from "./components/layout/Sidebar";
import TaskNotifications from "./components/common/TaskNotifications";
import VectaixMascot from "./components/common/VectaixMascot";
import HelpLink from "./components/common/HelpLink";
import AuthModal from "./components/modals/AuthModal";
import { useToast } from "./components/common/ToastProvider";
import { decorateConversationMessages, useConversationTasks } from "@/lib/client/hooks/useConversationTasks";
import { useAuthSession } from "@/lib/client/hooks/useAuthSession";
import { useChatScroll } from "@/lib/client/hooks/useChatScroll";
import { useUserSettings } from "@/lib/client/hooks/useUserSettings";
import { apiJson } from "@/lib/client/apiClient";
import { normalizeWebSearchSettings } from "@/lib/shared/webSearch";

const FONT_SIZE_CLASSES = { small: "text-size-small", medium: "text-size-medium", large: "text-size-large" };
const sortConvs = (list) => (Array.isArray(list) ? list.slice().sort((a, b) => (Number(Boolean(b?.pinned)) - Number(Boolean(a?.pinned))) || (new Date(b?.updatedAt || 0) - new Date(a?.updatedAt || 0))) : []);
const startAbort = (ref) => { ref.current?.abort(); return (ref.current = new AbortController()); };

export default function ChatApp({ initialUser }) {
  const { t, locale, setLocale, localizeMessage } = useI18n();
  const toast = useToast(), pathname = usePathname(), search = useSearchParams().toString(), parentNav = useMotionNavigation();
  const savedConvRef = useRef(typeof window !== "undefined" ? window.localStorage.getItem("vrelay-current-conversation") : null);
  const convLoadRef = useRef(null), convListRef = useRef(null), projReqRef = useRef(null), restoredRef = useRef(false), currentIdRef = useRef(null);
  const [convList, setConvList] = useState({ items: [], ready: false, error: false }), [currentConversationId, setCurrentConversationId] = useState(null);
  const [projects, setProjects] = useState([]), [activeProjectId, setActiveProjectId] = useState("all");
  const [panels, setPanels] = useState({ sidebar: false, projects: false, resources: false });
  const [messages, setMessages] = useState([]), [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState({ index: null, content: "", images: [] }), [composerRevision, setComposerRevision] = useState(0);
  const [view, setView] = useState({ pathname, search, revision: 0 });
  const { settings, isSettingsReady, assistant, webSearch, setWebSearch, chatSystemPrompt, fontSize, completionSoundVolume, settingsError, fetchSettings, resetSettings, avatar, nickname } = useUserSettings();
  const selectedConversation = convList.items.find((x) => x._id === currentConversationId);
  const projectId = currentConversationId ? selectedConversation?.projectId || null : activeProjectId === "all" ? null : activeProjectId;
  const isStreaming = messages.some((m) => m?.isStreaming === true);
  const cancelEdit = () => setEditing({ index: null, content: "", images: [] });
  const clearActiveChat = () => { setCurrentConversationId(null); setMessages([]); setComposerRevision((v) => v + 1); };
  const setPanel = (k, v) => setPanels((cur) => ({ ...cur, [k]: typeof v === "function" ? v(cur[k]) : v }));
  const stopOngoingChatWork = () => { convLoadRef.current?.abort(); convLoadRef.current = null; taskActions.invalidateView(); cancelEdit(); resetScroll(); setLoading(false); };
  const resetSessionView = () => {
    convListRef.current?.abort(); projReqRef.current?.abort(); resetSettings(); restoredRef.current = false;
    setConvList({ items: [], ready: false, error: false }); setProjects([]); setActiveProjectId("all");
    setCurrentConversationId(null); setMessages([]); setPanels((p) => ({ ...p, projects: false, resources: false }));
  };
  const auth = useAuthSession({ initialUser, toast, stopOngoingChatWork, fetchConversations, fetchSettings, onAuthenticated: resetSessionView, onAuthExpired: () => { resetSessionView(); savedConvRef.current = null; } });
  const { user, showAuthModal, handleAuthExpired } = auth;
  const syncLocation = useEffectEvent((fromHistory = false) => {
    const url = new URL(window.location.href);
    if (!["/", "/settings", "/help"].includes(url.pathname) || (url.pathname === view.pathname && url.searchParams.toString() === view.search)) return;
    const update = () => setView((cur) => ({ pathname: url.pathname, search: url.searchParams.toString(), revision: cur.revision + Number(fromHistory) }));
    if (fromHistory) animateChange(update, "workspace"); else update();
  });
  useEffect(() => { syncLocation(); }, [pathname, search]);
  useEffect(() => { const onPop = () => syncLocation(true); window.addEventListener("popstate", onPop); return () => window.removeEventListener("popstate", onPop); }, []);
  const navigate = (href, options) => {
    const target = new URL(href, window.location.href);
    if (!user || pathname === "/help" || target.origin !== window.location.origin || !["/", "/settings"].includes(target.pathname)) { parentNav.navigate(href, options); return; }
    if ((target.pathname === "/settings" && target.searchParams.get("section") === "admin" && !user.isAdmin) || target.href === window.location.href) return;
    animateChange(() => { window.history.pushState(null, "", target); setView((cur) => ({ pathname: target.pathname, search: target.searchParams.toString(), revision: cur.revision + 1 })); }, "workspace");
  };
  const openSettings = (section = "general") => navigate(`/settings?${new URLSearchParams({ section, ...(currentConversationId ? { conversationId: currentConversationId } : {}), ...(projectId ? { projectId } : {}) })}`);
  const helpOpen = pathname === "/help", settingsOpen = view.pathname === "/settings" && !helpOpen && Boolean(user) && !showAuthModal;
  const settingsParams = new URLSearchParams(view.search);
  const returnTo = ["/", "/media", "/media/image", "/media/audio"].includes(settingsParams.get("returnTo")) ? settingsParams.get("returnTo") : "/";
  const prevViewRef = useRef(view.pathname);
  useEffect(() => { if (prevViewRef.current === "/settings" && view.pathname === "/" && user) void fetchSettings(); prevViewRef.current = view.pathname; }, [view.pathname, user, fetchSettings]);
  useEffect(() => { document.title = helpOpen ? t("帮助文档 · Vectaix AI", "Help docs · Vectaix AI") : view.pathname === "/settings" ? t("设置 · Vectaix AI", "Settings · Vectaix AI") : t("Vectaix AI · AI 工作助手", "Vectaix AI · AI workspace"); }, [view.pathname, helpOpen, t]);
  const { chatEndRef, messageListRef, resetScroll, showScrollButton, handleMessageListScroll, scrollToBottom } = useChatScroll({ messages, isStreaming, active: Boolean(user) && !showAuthModal && !settingsOpen && !helpOpen });
  useEffect(() => {
    currentIdRef.current = currentConversationId;
    if (typeof window === "undefined") return;
    if (currentConversationId) window.localStorage.setItem("vrelay-current-conversation", currentConversationId);
    else window.localStorage.removeItem("vrelay-current-conversation");
  }, [currentConversationId]);
  useEffect(() => () => { convLoadRef.current?.abort(); convListRef.current?.abort(); projReqRef.current?.abort(); }, []);
  useEffect(() => {
    if (!panels.sidebar) return;
    const onKey = (e) => { if (e.key === "Escape" && !e.defaultPrevented && window.innerWidth < 768) setPanel("sidebar", false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [panels.sidebar]);
  async function fetchConversations() {
    const c = startAbort(convListRef);
    try {
      const data = await apiJson("/api/conversations", { signal: c.signal });
      if (c.signal.aborted) return;
      const next = sortConvs(data?.conversations || []);
      setConvList({ items: next, ready: true, error: false });
      if (currentIdRef.current && !next.some((x) => x._id === currentIdRef.current)) clearActiveChat();
    } catch (err) {
      if (c.signal.aborted) return;
      if (err.status === 401) { handleAuthExpired(); return; }
      setConvList((cur) => ({ ...cur, ready: true, error: true }));
    }
  }
  async function fetchProjects() {
    const c = startAbort(projReqRef);
    try {
      const data = await apiJson("/api/projects", { cache: "no-store", signal: c.signal });
      if (c.signal.aborted) return;
      setProjects(data.projects);
      setActiveProjectId((prev) => (prev && prev !== "all" && !data.projects.some((p) => p._id === prev) ? "all" : prev));
    } catch (err) { if (!c.signal.aborted) toast.error(localizeMessage(err.message)); }
  }
  const refreshProjects = useEffectEvent(fetchProjects);
  useEffect(() => { if (!user) return; const timer = setTimeout(refreshProjects, 0); return () => clearTimeout(timer); }, [user]);
  const taskActions = useConversationTasks({ user, conversationId: currentConversationId, projectId, webSearch, chatSystemPrompt, settingsReady: isSettingsReady, paused: loading, setMessages, setCurrentConversationId, onActivity: fetchConversations, onAuthExpired: handleAuthExpired, toast, completionSoundVolume });
  const busy = loading || taskActions.submitting || isStreaming;
  const startEdit = (index, msg) => {
    if (busy) return;
    const text = (typeof msg?.content === "string" && msg.content.trim()) || (Array.isArray(msg?.parts) ? msg.parts.map((p) => (typeof p?.text === "string" ? p.text.trim() : "")).filter(Boolean).join("\n\n").trim() : "");
    const images = (Array.isArray(msg?.parts) ? msg.parts : []).filter((p) => p?.inlineData?.fileId || p?.fileData?.fileId).map((p, idx) => ({ id: `existing-${(p.inlineData || p.fileData).fileId}-${idx}`, fileId: (p.inlineData || p.fileData).fileId, preview: p.inlineData?.url, file: p.fileData }));
    setEditing({ index, content: text, images });
  };
  const regenerateMessage = async (index) => {
    const prev = messages[index - 1];
    if (busy || prev?.role !== "user") return;
    const attachments = (prev.parts || []).flatMap((p) => { const f = p.inlineData || p.fileData; return f?.fileId ? [{ fileId: f.fileId, isImage: Boolean(p.inlineData) }] : []; });
    await taskActions.send({ text: prev.content, attachments, replaceFromMessageId: prev.id });
  };
  const submitEditedMessage = async () => { if (!busy && editing.index !== null && await taskActions.send({ text: editing.content, attachments: editing.images.map((f) => ({ fileId: f.fileId })), replaceFromMessageId: messages[editing.index].id })) cancelEdit(); };
  const startNewChat = () => { stopOngoingChatWork(); clearActiveChat(); if (window.innerWidth < 768) setPanel("sidebar", false); };
  const deleteMessageAt = (i) => { if (!busy && messages[i]?.id) taskActions.deleteMessage(messages[i].id); };
  const loadConversation = async (id, { silent = false } = {}) => {
    taskActions.invalidateView();
    const c = startAbort(convLoadRef);
    setLoading(true);
    if (!silent && window.innerWidth < 768) setPanel("sidebar", false);
    try {
      const data = await apiJson(`/api/conversations/${id}`, { cache: "no-store", signal: c.signal });
      if (c.signal.aborted || !data.conversation) return;
      cancelEdit(); resetScroll();
      setMessages(decorateConversationMessages(data.conversation.messages));
      setCurrentConversationId(id);
      if (!silent) setComposerRevision((v) => v + 1);
      setWebSearch(normalizeWebSearchSettings(data.conversation.settings?.webSearch, { defaultEnabled: true }));
    } catch (e) {
      if (c.signal.aborted) return;
      if (e.status === 401) handleAuthExpired();
      if (e.status === 404) { setConvList((cur) => ({ ...cur, items: cur.items.filter((x) => x._id !== id) })); if (currentIdRef.current === id) { cancelEdit(); clearActiveChat(); } }
      if (!silent) toast.error(["加载对话失败：{error}", "Could not load the chat: {error}", { error: localizeMessage(e?.message) }]);
    } finally { if (convLoadRef.current === c) { convLoadRef.current = null; setLoading(false); } }
  };
  const restoreConv = useEffectEvent((id) => loadConversation(id, { silent: true }));
  useEffect(() => {
    if (!user || !isSettingsReady || restoredRef.current || !convList.items.length) return;
    restoredRef.current = true;
    const saved = savedConvRef.current;
    if (!saved || !convList.items.some((c) => c?._id === saved)) return;
    const timer = setTimeout(() => restoreConv(saved), 0);
    return () => clearTimeout(timer);
  }, [convList.items, isSettingsReady, user]);
  const deleteConversation = async (id, e) => {
    e?.stopPropagation?.();
    try {
      await apiJson(`/api/conversations/${id}`, { method: "DELETE" });
      setConvList((cur) => ({ ...cur, items: cur.items.filter((c) => c._id !== id) }));
      if (currentIdRef.current === id) { stopOngoingChatWork(); clearActiveChat(); }
    } catch { toast.error(["删除对话失败，请重试", "Could not delete the chat. Please try again."]); }
  };
  const updateConversation = async (id, body, onSuccess, errMsg) => {
    try { await apiJson(`/api/conversations/${id}`, { method: "PUT", body }); await onSuccess(); }
    catch (err) { toast.error(errMsg || localizeMessage(err.message)); }
  };
  const isHome = messages.length === 0 && !loading;
  const visibleConversations = convList.items.filter((item) => activeProjectId === "all" || (item.projectId || null) === activeProjectId);
  const projectName = projects.find((item) => item._id === projectId)?.name;
  const starterPrompts = [
    [Compass, t("调研一个主题", "Research a topic"), t("帮我调研一个主题，查找可靠来源，比较不同观点，整理成一份有出处的报告。先问我想研究什么。", "Help me research a topic, find reliable sources, compare different perspectives, and write a report with citations. Start by asking what I want to research.")],
    [BarChart3, t("分析文件和数据", "Analyze files and data"), t("帮我分析资料、提取关键数据，再制作一份可下载的报告或表格。先告诉我需要提供哪些资料。", "Help me analyze files, extract the key data, and create a downloadable report or spreadsheet. Start by telling me which files to provide.")],
    [Sparkles, t("起草一份文稿", "Draft a document"), t("帮我起草一份文稿。先问我主题、读者和用途，再确定大纲并撰写初稿。", "Help me draft a document. Ask about the topic, audience, and purpose, then create an outline and a first draft.")],
  ];
  return (
    <NavigationScope navigate={navigate}>
      {showAuthModal ? (
        <AuthModal authMode={auth.authMode} email={auth.email} password={auth.password} confirmPassword={auth.confirmPassword} onEmailChange={auth.setEmail} onPasswordChange={auth.setPassword} onConfirmPasswordChange={auth.setConfirmPassword} onSubmit={auth.handleAuth} onPasskey={auth.handlePasskeyAuth} onToggleMode={() => auth.setAuthMode((m) => (m === "login" ? "register" : "login"))} loading={auth.authLoading} />
      ) : (
        <div className="h-full" hidden={settingsOpen || helpOpen} inert={settingsOpen || helpOpen}>
          <div className="app-root app-shell flex overflow-hidden">
            <Sidebar
              projects={projects} activeProjectId={activeProjectId} isOpen={panels.sidebar} conversations={visibleConversations} conversationsReady={convList.ready} conversationsError={convList.error}
              onRetryConversations={fetchConversations} currentConversationId={currentConversationId} user={user} avatar={avatar} nickname={nickname} profileReady={isSettingsReady}
              onSelectProject={(id) => { setActiveProjectId(id); startNewChat(); }} onManageProjects={() => setPanel("projects", true)} onStartNewChat={startNewChat} onLoadConversation={loadConversation} onDeleteConversation={deleteConversation}
              onMoveConversation={(id, nextProj) => updateConversation(id, { projectId: nextProj }, async () => { await fetchConversations(); if (id === currentConversationId) setActiveProjectId(nextProj); })}
              onRenameConversation={(id, title) => updateConversation(id, { title }, () => setConvList((cur) => ({ ...cur, items: cur.items.map((c) => (c._id === id ? { ...c, title } : c)) })), ["重命名失败，请重试", "Could not rename the chat. Please try again."])}
              onTogglePinConversation={(id, pinned) => updateConversation(id, { pinned }, () => setConvList((cur) => ({ ...cur, items: sortConvs(cur.items.map((c) => (c._id === id ? { ...c, pinned, updatedAt: new Date().toISOString() } : c))) })), ["操作失败，请重试", "The action failed. Please try again."])}
              onOpenProfile={() => { setPanel("sidebar", false); openSettings("general"); }} onLogout={auth.handleLogout} onClose={() => setPanel("sidebar", false)}
            />
            <AnimatePresence>{panels.sidebar && <motion.button key="sidebar-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} onClick={() => setPanel("sidebar", false)} type="button" aria-label={t("收起对话列表", "Close chat list")} tabIndex={-1} className="fixed inset-0 z-[45] bg-black/30 dark:bg-black/60 md:hidden" />}</AnimatePresence>
            <div style={{ viewTransitionName: "workspace-content" }} className="app-panel relative flex min-w-0 flex-1 flex-col overflow-hidden">
              <header className={`z-40 flex min-h-14 items-center gap-1 border-b px-2 py-1.5 transition-colors duration-300 sm:px-4 ${!isHome ? "border-zinc-200" : "border-transparent"}`}>
                <button onClick={() => setPanel("sidebar", (v) => !v)} type="button" aria-label={panels.sidebar ? t("收起对话列表", "Close chat list") : t("打开对话列表", "Open chat list")} aria-expanded={panels.sidebar} className="icon-button shrink-0 p-2 md:hidden"><Menu size={20} /></button>
                {!isHome && <VectaixMascot variant="chat" busy={loading || isStreaming} size={30} className="rise-in" />}
                {!isHome ? <h1 key={selectedConversation?.title} className="rise-in min-w-0 flex-1 truncate px-1 text-sm font-medium text-zinc-800 sm:px-0">{selectedConversation?.title || t("新任务", "New task")}</h1> : <span className="flex-1" />}
                <div className="flex shrink-0 items-center sm:gap-1">
                  {user?.id && <HelpLink />}
                  <button type="button" onClick={() => setLocale(locale === "zh" ? "en" : "zh")} lang={locale === "zh" ? "en" : "zh"} aria-label={t("切换为 English", "Switch to 中文")} className="icon-button min-h-10 px-2 text-xs font-medium">{locale === "zh" ? "English" : "中文"}</button>
                  <button type="button" onClick={() => animateChange(() => setPanel("resources", true), "resources")} className="icon-button min-h-10 gap-1.5 px-2 text-sm" aria-label={projectName ? t("{project}：资料与成果", "{project}: files and results", { project: projectName }) : t("资料与成果", "Files and results")}><FolderOpen size={18} /><span className="hidden max-w-28 truncate sm:inline">{projectName || t("资料", "Files")}</span></button>
                  <button onClick={startNewChat} type="button" aria-label={t("新任务", "New task")} className="icon-button min-h-10 px-2 md:hidden"><SquarePen size={19} /></button>
                </div>
              </header>
              <main className="chat-main" data-home={isHome || undefined}>
                <MessageList
                  home={isHome} tasks={taskActions.tasks} messages={messages} loading={loading} chatEndRef={chatEndRef} listRef={messageListRef} onScroll={handleMessageListScroll}
                  editingMsgIndex={editing.index} editingContent={editing.content} editingImages={editing.images} fontSizeClass={FONT_SIZE_CLASSES[fontSize]}
                  onEditingContentChange={(content) => setEditing((cur) => ({ ...cur, content }))} onEditingImageRemove={(imgId) => setEditing((cur) => ({ ...cur, images: cur.images.filter((x) => x.id !== imgId) }))}
                  onCancelEdit={cancelEdit} onSubmitEdit={submitEditedMessage} onCopy={(text) => navigator.clipboard.writeText(text)}
                  onDeleteModelMessage={deleteMessageAt} onDeleteUserMessage={deleteMessageAt} onRegenerateModelMessage={regenerateMessage} onStartEdit={startEdit}
                  userAvatar={avatar} userNickname={nickname} assistant={assistant}
                />
                <div className="composer-wrapper safe-bottom relative z-20 px-4 pt-2">
                  <AnimatePresence>
                    {showScrollButton && (
                      <motion.button
                        initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={{ duration: 0.16 }}
                        onClick={scrollToBottom} style={{ x: "-50%" }} type="button" aria-label={t("滚动到底部", "Scroll to bottom")}
                        className="absolute bottom-full left-1/2 z-30 mb-2 flex h-10 w-10 items-center justify-center rounded-full border border-zinc-200 bg-white text-zinc-500 shadow-pop transition-colors hover:text-primary dark:border-zinc-700"
                      ><ChevronDown size={22} /></motion.button>
                    )}
                  </AnimatePresence>
                  {settingsError && (
                    <div role="alert" className="mx-auto mb-2 flex max-w-4xl items-center justify-between gap-3 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300">
                      <span>{t("设置加载失败：{error}", "Could not load settings: {error}", { error: localizeMessage(settingsError) })}</span>
                      <button type="button" onClick={fetchSettings} className="shrink-0 rounded-lg px-3 py-1.5 font-medium hover:bg-red-100 dark:hover:bg-red-900/40">{t("重新加载设置", "Reload settings")}</button>
                    </div>
                  )}
                  <Composer scopeKey={composerRevision} loading={busy || !isSettingsReady} isStreaming={isStreaming} isWaitingForAI={false} onSend={taskActions.send} onStop={taskActions.stop} />
                </div>
                <div className="home-tray">
                  {isHome && (
                    <div role="group" aria-label={t("从这些任务开始", "Start with one of these")} className="starter-prompts">
                      {starterPrompts.map(([Icon, title, desc], i) => <button type="button" key={title} disabled={busy || !isSettingsReady} title={desc} onClick={() => taskActions.send({ text: desc, attachments: [] })} style={{ "--i": i }} className="starter-prompt"><Icon size={15} strokeWidth={1.7} />{title}</button>)}
                    </div>
                  )}
                </div>
              </main>
            </div>
            <ChatResourcesPanel open={panels.resources} onClose={() => animateChange(() => setPanel("resources", false), "resources")} conversationId={currentConversationId} projectId={projectId} tasks={taskActions.tasks} messages={messages} />
          </div>
        </div>
      )}
      {settingsOpen && <SettingsCenter key={view.revision} user={{ ...user, userId: user.id }} initialSection={settingsParams.get("section") || "general"} initialAdminSection={settingsParams.get("adminSection") || "models"} initialSettings={settings} conversationId={settingsParams.get("conversationId")} projectId={settingsParams.get("projectId")} returnTo={returnTo} />}
      {!showAuthModal && <>
        <TaskNotifications userId={settings ? user?.id : null} />
        <ProjectManager open={panels.projects} onClose={() => setPanel("projects", false)} projects={projects} onChanged={async () => { await fetchProjects(); await fetchConversations(); }} onSelectProject={(id) => { setActiveProjectId(id); startNewChat(); }} />
      </>}
    </NavigationScope>
  );
}
