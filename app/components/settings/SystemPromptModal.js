"use client";
import { useEffect, useRef, useState } from "react";
import { X, Plus, Trash2, Edit3, MessageSquareQuote, Check } from "lucide-react";
import { useI18n } from "@/lib/client/i18n";
import { useToast } from "../common/ToastProvider";
import Modal from "../modals/Modal";
import ConfirmModal from "../modals/ConfirmModal";

export default function SystemPromptModal({ open, onClose, chatSystemPrompt, onChatSystemPromptSave, systemPrompts, addSystemPrompt, updateSystemPrompt, deleteSystemPrompt }) {
  const { t } = useI18n(), toast = useToast();
  const [draft, setDraft] = useState(""), [saving, setSaving] = useState(false), [editing, setEditing] = useState(null), [deleteId, setDeleteId] = useState(null);
  const savingRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => { setDraft(chatSystemPrompt || ""); setEditing(null); }, 0);
    return () => clearTimeout(timer);
  }, [open, chatSystemPrompt]);

  const withSaving = async (fn, fallbackErr) => {
    if (savingRef.current) return;
    savingRef.current = true; setSaving(true);
    try { await fn(); } catch (e) { toast.error(e?.message || fallbackErr); } finally { savingRef.current = false; setSaving(false); }
  };
  const handleSave = () => withSaving(async () => {
    await onChatSystemPromptSave(draft);
    toast.success(draft.trim() ? ["对话指令已生效", "Chat instructions saved"] : ["对话指令已清除", "Chat instructions cleared"]);
    onClose();
  }, ["保存失败", "Could not save"]);
  const submitPreset = () => {
    if (!editing.name.trim() || !editing.content.trim()) { toast.warning(["名称和内容不能为空", "Enter a name and instructions."]); return; }
    void withSaving(async () => {
      if (editing.id === "new") { await addSystemPrompt(editing.name, editing.content); toast.success(["已创建模板", "Template created"]); }
      else { await updateSystemPrompt(editing.id, editing.name, editing.content); toast.success(["已更新模板", "Template updated"]); }
      setEditing(null);
    }, ["保存失败", "Could not save"]);
  };
  const confirmDelete = () => withSaving(async () => {
    await deleteSystemPrompt(deleteId); toast.success(["已删除模板", "Template deleted"]);
    if (editing?.id === deleteId) setEditing(null);
    setDeleteId(null);
  }, ["删除失败", "Could not delete"]);

  const fieldCls = "w-full border border-zinc-200 bg-zinc-50 text-sm text-zinc-800 transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:opacity-60 dark:border-zinc-700";
  return (
    <>
      <Modal open={open} onClose={onClose} onEscape={() => { if (editing) setEditing(null); else onClose(); }} disabled={saving || Boolean(deleteId)} lockScroll ariaLabel={t("对话指令与模板", "Chat instructions and templates")} containerClass="p-3 sm:p-6" panelClass="flex h-[90dvh] max-h-[800px] w-full max-w-5xl flex-col-reverse overflow-hidden rounded-3xl border border-zinc-200 bg-white shadow-pop dark:border-zinc-700 md:h-[80dvh] md:flex-row">
        <div className="flex h-[38%] w-full shrink-0 flex-col border-t border-zinc-200 bg-zinc-50 md:h-auto md:w-72 md:border-r md:border-t-0 lg:w-80">
          <div className="flex shrink-0 items-center border-b border-zinc-200 px-5 py-3 md:py-4"><h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-800"><MessageSquareQuote size={16} className="text-primary" />{t("指令模板", "Instruction templates")}</h3></div>
          <div className="fade-scrollbar flex-1 space-y-2 overflow-y-auto p-3">
            {systemPrompts?.length ? systemPrompts.map((p) => (
              <div key={p._id} className="group relative flex cursor-pointer flex-col rounded-2xl border border-zinc-200 bg-white p-3.5 transition-colors hover:border-primary/40">
                <button type="button" disabled={saving} aria-label={t("应用模板：{name}", "Apply template: {name}", { name: p.name })} onClick={() => { setDraft(p.content); toast.success(["已载入模板：{name}", "Loaded template: {name}", { name: p.name }]); }} className="focus-ring absolute inset-0 rounded-2xl" />
                <div className="mb-1.5 flex items-start justify-between">
                  <h4 className="truncate pr-16 text-sm font-semibold text-zinc-800">{p.name}</h4>
                  <div className="preset-actions absolute right-2 top-2 z-10 flex opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                    <button type="button" disabled={saving} onClick={(e) => { e.stopPropagation(); setEditing({ id: p._id, name: p.name, content: p.content }); }} aria-label={t("编辑模板：{name}", "Edit template: {name}", { name: p.name })} className="rounded-lg border border-zinc-200 bg-white p-1.5 text-zinc-500 hover:text-primary disabled:opacity-50 dark:border-zinc-700"><Edit3 size={14} /></button>
                    <button type="button" disabled={saving} onClick={(e) => { e.stopPropagation(); setDeleteId(p._id); }} aria-label={t("删除模板：{name}", "Delete template: {name}", { name: p.name })} className="ml-1 rounded-lg border border-zinc-200 bg-white p-1.5 text-zinc-500 hover:text-red-500 disabled:opacity-50 dark:border-zinc-700"><Trash2 size={14} /></button>
                  </div>
                </div>
                <p className="line-clamp-2 text-xs leading-relaxed text-zinc-500">{p.content}</p>
              </div>
            )) : <div className="flex h-full flex-col items-center justify-center px-4 py-8 text-center"><p className="text-sm text-zinc-600">{t("暂无模板", "No templates yet")}</p><p className="mt-1 text-xs text-zinc-500">{t("编辑内容后可存为模板", "Write instructions, then save them as a template.")}</p></div>}
          </div>
        </div>
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-white">
          <div className="flex shrink-0 items-start justify-between gap-3 border-b border-zinc-100 px-5 py-4 sm:px-6">
            <div className="min-w-0"><h2 className="text-lg font-semibold text-zinc-800">{t("对话指令与模板", "Chat instructions and templates")}</h2><p className="mt-1 text-xs text-zinc-500">{t("保存常用工作要求，随时选择适合当前工作的模板。", "Save instructions you use often and choose a template for your current task.")}</p></div>
            <button type="button" disabled={saving} onClick={onClose} aria-label={t("关闭", "Close")} className="shrink-0 rounded-xl p-2 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-50"><X size={20} /></button>
          </div>
          <div className="fade-scrollbar flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5 sm:p-6">
            {editing ? (
              <div className="flex h-full flex-col">
                <h3 className="mb-4 text-sm font-semibold text-zinc-800">{editing.id === "new" ? t("新建模板", "Create template") : t("编辑模板", "Edit template")}</h3>
                <input type="text" aria-label={t("模板名称", "Template name")} maxLength={50} disabled={saving} placeholder={t("模板名称，例如：前端专家", "Template name, such as Frontend expert")} value={editing.name} onChange={(e) => setEditing((c) => ({ ...c, name: e.target.value }))} className={`${fieldCls} mb-4 rounded-xl p-3.5`} />
                <textarea disabled={saving} maxLength={10000} aria-label={t("模板指令", "Template instructions")} className={`${fieldCls} fade-scrollbar min-h-32 flex-1 resize-none rounded-xl p-4 leading-relaxed`} placeholder={t("输入模板中的对话指令…", "Enter instructions for this template…")} value={editing.content} onChange={(e) => setEditing((c) => ({ ...c, content: e.target.value }))} />
                <div className="mt-4 flex shrink-0 justify-end gap-3">
                  <button type="button" disabled={saving} onClick={() => setEditing(null)} className="rounded-xl px-5 py-2.5 text-sm font-medium text-zinc-600 hover:bg-zinc-100 disabled:opacity-50">{t("取消", "Cancel")}</button>
                  <button type="button" disabled={saving} onClick={submitPreset} className="btn-primary flex items-center gap-2 rounded-xl px-6 py-2.5 text-sm font-medium disabled:opacity-50"><Check size={16} />{t("保存模板", "Save template")}</button>
                </div>
              </div>
            ) : (
              <div className="flex h-full flex-col">
                <div className="mb-3 flex shrink-0 items-center justify-between">
                  <label htmlFor="system-prompt-draft" className="text-sm font-semibold text-zinc-800">{t("后续对话使用的指令", "Instructions for future chats")}</label>
                  <button type="button" disabled={saving} onClick={() => { if (!draft.trim()) toast.warning(["当前内容为空，请输入内容后再存为模板", "Add some instructions before saving a template."]); else setEditing({ id: "new", name: t("新模板", "New template"), content: draft }); }} className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-primary hover:bg-primary/10 disabled:opacity-50"><Plus size={14} />{t("存为新模板", "Save as new template")}</button>
                </div>
                <textarea id="system-prompt-draft" disabled={saving} maxLength={10000} className={`${fieldCls} fade-scrollbar min-h-32 flex-1 resize-none rounded-2xl p-4 text-[15px] leading-relaxed sm:p-5`} placeholder={t("填写你希望助手遵守的工作要求，例如语言、格式和表达习惯。", "Describe how you want the assistant to work, including language, format, and writing style.")} value={draft} onChange={(e) => setDraft(e.target.value)} />
              </div>
            )}
          </div>
          {!editing && (
            <div className="flex shrink-0 items-center justify-between gap-3 border-t border-zinc-100 bg-white px-5 py-3 sm:px-6 sm:py-4">
              <div className="hidden text-xs text-zinc-500 sm:block">{t("保存后将用于后续对话", "Saved instructions apply to future chats")}</div>
              <div className="ml-auto flex items-center gap-3">
                <button type="button" disabled={saving} onClick={onClose} className="rounded-xl px-5 py-2.5 text-sm font-medium text-zinc-600 hover:bg-zinc-100 disabled:opacity-50">{t("取消", "Cancel")}</button>
                <button type="button" disabled={saving} onClick={handleSave} className="btn-primary flex items-center gap-2 rounded-xl px-6 py-2.5 text-sm font-medium disabled:opacity-50"><Check size={16} />{saving ? t("保存中…", "Saving…") : t("保存指令", "Save instructions")}</button>
              </div>
            </div>
          )}
        </div>
      </Modal>
      <ConfirmModal open={Boolean(deleteId)} onClose={() => setDeleteId(null)} onConfirm={confirmDelete} title={t("删除模板", "Delete template")} message={t("确定要删除这个模板吗？此操作无法撤销。", "Delete this template? This action is permanent.")} confirmText={t("删除", "Delete")} danger />
    </>
  );
}
