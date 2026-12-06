"use client";
import { useI18n } from "@/lib/client/i18n";
import { clientText, getClientLocale } from "@/lib/shared/i18n.mjs";
import { localizeMessage } from "@/lib/shared/systemMessages.mjs";
import { normalizeWebBrowsingIdentifier } from "@/lib/shared/webBrowsing";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { apiJson } from "@/lib/client/apiClient";
import { playCompletionSound, unlockCompletionSound } from "@/lib/client/chat/completionSound";

const ACTIVE = new Set(["queued", "running", "waiting_media", "waiting_approval"]);

export function decorateConversationMessages(messages) {
  if (!Array.isArray(messages)) return [];
  return messages.map((m) => ({
    ...m,
    tools: Array.isArray(m?.tools) ? m.tools.map((tl) => (tl && typeof tl === "object" ? { ...tl, identifier: normalizeWebBrowsingIdentifier(tl.identifier) || tl.identifier } : tl)) : m?.tools,
    isStreaming: m?.role === "model" && ACTIVE.has(m?.taskStatus),
    isWaitingFirstChunk: false,
    isThinkingStreaming: false,
  }));
}

export function useConversationTasks({ user, conversationId, projectId, webSearch, chatSystemPrompt, settingsReady, paused, setMessages, setCurrentConversationId, onActivity, onAuthExpired, toast, completionSoundVolume }) {
  const { t } = useI18n();
  const [tasks, setTasks] = useState([]), [submitting, setSubmitting] = useState(false), [revision, setRevision] = useState(0);
  const currentId = useRef(conversationId), viewRevision = useRef(0), lock = useRef(false), prevStatuses = useRef(new Map());
  const applyUpdate = useEffectEvent((conversation, nextTasks) => {
    const byId = new Map(nextTasks.map((tk) => [tk._id, tk]));
    setMessages(decorateConversationMessages(conversation.messages.map((m) => {
      const tk = byId.get(String(m.taskId));
      return tk ? { ...m, taskStatus: tk.status, content: tk.output, thought: tk.thought, artifacts: tk.artifacts, citations: tk.citations } : m;
    })));
    setTasks(nextTasks);
    for (const tk of nextTasks) {
      const prev = prevStatuses.current.get(tk._id);
      if (prev && ACTIVE.has(prev) && !ACTIVE.has(tk.status)) { if (tk.status === "completed") playCompletionSound(completionSoundVolume); onActivity(); }
      prevStatuses.current.set(tk._id, tk.status);
    }
  });
  const reportError = useEffectEvent((err) => { if (err.status === 401) onAuthExpired(); else toast.error(err.message); });
  useEffect(() => {
    currentId.current = conversationId;
    let disposed = false, timer;
    const poll = async () => {
      if (paused) return;
      if (!user || !conversationId) { if (!disposed) setTasks([]); return; }
      try {
        const [conv, taskData] = await Promise.all([apiJson(`/api/conversations/${conversationId}`, { cache: "no-store" }), apiJson(`/api/tasks?conversationId=${conversationId}`, { cache: "no-store" })]);
        if (disposed) return;
        applyUpdate(conv.conversation, taskData.tasks);
        if (taskData.tasks.some((tk) => ACTIVE.has(tk.status) || tk.mediaTasks?.some((m) => !["completed", "failed", "canceled"].includes(m.status)))) timer = setTimeout(poll, 1200);
      } catch (err) {
        if (!disposed) { err.message = clientText("{error}；请重新打开对话查看进度。", "{error} Reopen the conversation to check progress.", { error: localizeMessage(err.message, getClientLocale()) }); reportError(err); }
      }
    };
    timer = setTimeout(poll, 0);
    return () => { disposed = true; clearTimeout(timer); };
  }, [user, conversationId, revision, paused]);
  const send = async ({ text, attachments = [], replaceFromMessageId } = {}) => {
    if (lock.current || !user || paused) return false;
    if (!settingsReady) { toast.error(["请等待个人设置加载完成后再发送", "Wait for your settings to load before sending."]); return false; }
    if (!text?.trim() && !attachments.length) return false;
    lock.current = true; setSubmitting(true); unlockCompletionSound();
    const sourceId = conversationId, sourceRev = viewRevision.current;
    try {
      const data = await apiJson("/api/tasks", { method: "POST", body: { conversationId, projectId, webSearch, chatSystemPrompt, prompt: text?.trim() || t("请分析附件", "Please analyze the attachments."), attachments: attachments.map((x) => ({ fileId: x.fileId })), requestId: crypto.randomUUID(), ...(replaceFromMessageId ? { replaceFromMessageId } : {}) } });
      if (currentId.current === sourceId && viewRevision.current === sourceRev) {
        currentId.current = data.conversation._id; setCurrentConversationId(data.conversation._id);
        setMessages(decorateConversationMessages(data.conversation.messages));
        setTasks((prev) => [data.task, ...prev.filter((tk) => tk._id !== data.task._id)]);
        prevStatuses.current.set(data.task._id, data.task.status); setRevision((v) => v + 1);
      }
      onActivity(); return true;
    } catch (err) {
      if (viewRevision.current !== sourceRev) return false;
      if (err.status === 401) onAuthExpired(); else toast.error(err.message);
      return false;
    } finally { lock.current = false; setSubmitting(false); }
  };
  const stop = async () => {
    const task = tasks.find((tk) => ACTIVE.has(tk.status) && tk.conversationId === conversationId);
    if (!task) return;
    try { await apiJson(`/api/tasks/${task._id}/stop`, { method: "POST" }); setRevision((v) => v + 1); } catch (err) { toast.error(err.message); }
  };
  const deleteMessage = async (messageId) => {
    try { await apiJson(`/api/conversations/${conversationId}`, { method: "PUT", body: { deleteMessageId: messageId } }); setRevision((v) => v + 1); onActivity(); }
    catch (err) { toast.error(err.message); }
  };
  return { tasks: tasks.filter((tk) => tk.conversationId === conversationId), submitting, send, stop, deleteMessage, invalidateView: () => { viewRevision.current += 1; } };
}
