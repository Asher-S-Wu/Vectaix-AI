"use client";
import { useEffect, useState } from "react";
import { Download, File, Folder, MoreHorizontal, Plus, RefreshCw, Search, Upload } from "lucide-react";
import { useI18n } from "@/lib/client/i18n";
import Select from "@/app/components/common/Select";
import ChatSettingsDialog, { fieldClass, buttonClass } from "@/app/components/chat/ChatSettingsDialog";
import { apiJson, apiRequest } from "@/lib/client/apiClient";
import { downloadBlob } from "@/lib/client/messageExport";

const OWNER_LABELS = {
  library: ["个人文件", "Personal files"], project: ["项目文件", "Project files"], conversation: ["对话附件", "Chat attachments"],
  task: ["任务文件", "Task files"], temporary: ["临时文件", "Temporary files"], avatar: ["头像", "Avatar"],
  "image-result": ["图片生成", "Generated image"], "audio-generation": ["语音生成", "Generated speech"],
};
const TITLES = {
  file: ["文件详情", "File details"], rename: ["重命名文件", "Rename file"], edit: ["编辑文本", "Edit text"],
  move: ["移动文件", "Move files"], copy: ["复制到项目", "Copy to project"], delete: ["删除文件", "Delete files"],
  createFolder: ["新建文件夹", "New folder"], renameFolder: ["重命名文件夹", "Rename folder"],
  moveFolder: ["移动文件夹", "Move folder"], deleteFolder: ["删除文件夹", "Delete folder"],
};
const NOTICES = {
  rename: ["文件已重命名", "File renamed"], edit: ["文本已保存", "Text saved"], createFolder: ["文件夹已创建", "Folder created"],
  renameFolder: ["文件夹已重命名", "Folder renamed"], moveFolder: ["文件夹已移动", "Folder moved"], delete: ["文件已删除", "Files deleted"],
  move: ["文件已移动", "Files moved"], copy: ["已复制到项目", "Copied to project"], deleteFolder: ["文件夹已删除", "Folder deleted"],
};
const DialogField = ({ label, children }) => <label className="block space-y-2 text-sm"><span>{label}</span>{children}</label>;

export default function FilesPanel() {
  const { t, locale, formatDate, formatNumber, formatSize, localizeMessage } = useI18n();
  const ownerLabel = (k) => (OWNER_LABELS[k] ? t(...OWNER_LABELS[k]) : k);
  const [data, setData] = useState({ files: [], folders: [] });
  const [folderId, setFolderId] = useState(""), [selected, setSelected] = useState([]), [query, setQuery] = useState(""), [sort, setSort] = useState("name");
  const [dialog, setDialog] = useState(null), [error, setError] = useState(""), [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false), [loading, setLoading] = useState(true), [projects, setProjects] = useState([]);

  useEffect(() => {
    let active = true;
    apiJson(`/api/library?folderId=${folderId}`).then((v) => { if (active) setData(v); }).catch((e) => { if (active) setError(e.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [folderId]);
  useEffect(() => {
    let active = true;
    apiJson("/api/projects").then((v) => { if (active) setProjects(v.projects); }).catch((e) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);

  const navigate = (id) => { if (id !== folderId) { setFolderId(id); setSelected([]); setQuery(""); setDialog(null); setError(""); setNotice(null); setLoading(true); } };
  const load = async () => { const v = await apiJson(`/api/library?folderId=${folderId}`); setData(v); setSelected((cur) => cur.filter((id) => v.files.some((f) => f.fileId === id))); };
  const act = async (fn, msg) => { setBusy(true); setError(""); setNotice(null); try { await fn(); if (msg) setNotice(msg); } catch (e) { setError(e.message); } finally { setBusy(false); } };

  const currentFolder = data.folders.find((f) => f._id === folderId);
  const trail = (start) => { const list = []; for (let f = start; f; f = data.folders.find((x) => x._id === f.parentId)) list.unshift(f); return list; };
  const folderPath = (id) => trail(data.folders.find((x) => x._id === id)).map((f) => f.name).join(" / ");
  const breadcrumbs = trail(currentFolder), loc = locale === "zh" ? "zh-CN" : "en-US", q = query.trim().toLowerCase();
  const files = data.files.filter((f) => f.name.toLowerCase().includes(q)).sort((a, b) => (sort === "size" ? b.size - a.size : sort === "updated" ? new Date(b.updatedAt) - new Date(a.updatedAt) : a.name.localeCompare(b.name, loc, { numeric: true })));
  const folders = data.folders.filter((f) => (f.parentId || "") === folderId && f.name.toLowerCase().includes(q)).sort((a, b) => (sort === "updated" ? new Date(b.updatedAt) - new Date(a.updatedAt) : a.name.localeCompare(b.name, loc, { numeric: true })));
  const allSelected = files.length > 0 && files.every((f) => selected.includes(f.fileId));

  const download = (ids) => act(async () => {
    let res;
    try { res = await fetch("/api/library/download", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fileIds: ids }) }); }
    catch { throw new Error(t("网络连接失败，请检查网络后重试。", "Could not connect. Check your network and try again.")); }
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || t("下载失败，请重试。", "Download failed. Please try again."));
    downloadBlob(await res.blob(), "files.zip");
  }, ["已开始下载", "Download started"]);
  const openEdit = (file) => act(async () => { const r = await apiJson(`/api/library/files/${file.fileId}?text=1`); setDialog({ type: "edit", file: r.file, name: r.file.name, content: r.content }); });
  const openDelete = (ids) => act(async () => {
    const v = await apiJson(`/api/library?folderId=${folderId}`);
    setData(v);
    const chosen = v.files.filter((f) => ids.includes(f.fileId));
    setSelected((cur) => cur.filter((id) => v.files.some((f) => f.fileId === id)));
    setDialog({ type: "delete", ids: chosen.filter((f) => !f.deletionBlockedReason).map((f) => f.fileId), blocked: chosen.filter((f) => f.deletionBlockedReason) });
  });
  const closeDialog = () => { if (!busy) { setDialog(null); setError(""); } };

  const saveDialog = () => act(async () => {
    const { type } = dialog;
    if (type === "rename" || type === "edit") await apiJson(`/api/library/files/${dialog.file.fileId}`, { method: "PATCH", body: { name: dialog.name.trim(), ...(type === "edit" ? { content: dialog.content } : {}) } });
    else if (type === "createFolder") await apiJson("/api/library/folders", { method: "POST", body: { name: dialog.name.trim(), parentId: folderId || null } });
    else if (type === "renameFolder") await apiJson(`/api/library/folders/${dialog.folder._id}`, { method: "PATCH", body: { name: dialog.name.trim() } });
    else if (type === "moveFolder") await apiJson(`/api/library/folders/${dialog.folder._id}`, { method: "PATCH", body: { parentId: dialog.target || null } });
    else if (type === "delete") {
      await apiJson("/api/library", { method: "DELETE", body: { fileIds: dialog.ids } });
      setSelected((cur) => cur.filter((id) => !dialog.ids.includes(id)));
      setData((cur) => ({ ...cur, files: cur.files.filter((f) => !dialog.ids.includes(f.fileId)) }));
    } else if (type === "move" || type === "copy") {
      for (const id of dialog.ids) {
        if (type === "move") await apiJson(`/api/library/files/${id}`, { method: "PATCH", body: { folderId: dialog.target || null } });
        else await apiJson(`/api/library/files/${id}/copy`, { method: "POST", body: { projectId: dialog.target } });
        setSelected((cur) => cur.filter((v) => v !== id));
        if (type === "move" && dialog.target !== folderId) setData((cur) => ({ ...cur, files: cur.files.filter((f) => f.fileId !== id) }));
        setDialog((cur) => ({ ...cur, ids: cur.ids.filter((v) => v !== id) }));
      }
    } else if (type === "deleteFolder") {
      await apiJson(`/api/library/folders/${dialog.folder._id}`, { method: "DELETE" });
      if (dialog.folder._id === folderId) { navigate(dialog.folder.parentId || ""); return; }
    }
    await load(); setDialog(null);
  }, NOTICES[dialog?.type]);

  const handleUpload = (e) => {
    const uploads = [...e.target.files]; e.target.value = "";
    if (!uploads.length) return;
    act(async () => {
      const body = new FormData();
      uploads.forEach((f) => body.append("files", f));
      if (folderId) body.append("folderId", folderId);
      await apiRequest("/api/library/upload", { method: "POST", body });
      await load();
    }, ["上传完成", "Upload complete"]);
  };

  const folderActions = (folder) => (
    <div className="flex flex-wrap gap-2">
      <button type="button" className={buttonClass} disabled={busy || loading} onClick={() => setDialog({ type: "renameFolder", folder, name: folder.name })}>{t("重命名", "Rename")}</button>
      <button type="button" className={buttonClass} disabled={busy || loading} onClick={() => setDialog({ type: "moveFolder", folder, target: folder.parentId || "" })}>{t("移动", "Move")}</button>
      <button type="button" className={`${buttonClass} text-red-600`} disabled={busy || loading} onClick={() => setDialog({ type: "deleteFolder", folder })}>{t("删除", "Delete")}</button>
    </div>
  );
  const moveFolders = dialog?.type === "moveFolder" ? data.folders.filter((f) => !trail(f).some((x) => x._id === dialog.folder._id)) : data.folders;
  const submitDisabled = Boolean(busy || (dialog?.name !== undefined && !dialog.name.trim()) || (dialog?.type === "copy" && !dialog.target) || (dialog?.type === "move" && dialog.target === folderId) || (dialog?.type === "moveFolder" && dialog.target === (dialog.folder.parentId || "")) || (dialog?.ids && !dialog.ids.length));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0"><h3 className="font-semibold">{t("个人文件库", "Your file library")}</h3><p className="mt-1 text-sm text-zinc-500">{t("整理附件和生成文件，随时下载或复制到项目。", "Organize attachments and generated files. Download them or copy them to a project.")}</p></div>
        <button type="button" className={buttonClass} disabled={busy || loading} onClick={() => act(load, ["已刷新", "Refreshed"])}><RefreshCw size={16} />{t("刷新", "Refresh")}</button>
      </div>
      {error && !dialog && <p role="alert" className="text-sm text-red-500">{localizeMessage(error)}</p>}
      {notice && <p role="status" className="text-sm text-primary">{t(...notice)}</p>}
      <nav aria-label={t("文件夹路径", "Folder path")} className="flex flex-wrap items-center gap-2 text-sm">
        <button type="button" disabled={busy} aria-current={!folderId ? "page" : undefined} className={`rounded-md px-1.5 py-1 hover:bg-zinc-100 ${folderId ? "text-primary" : "font-medium"}`} onClick={() => navigate("")}>{t("根目录", "Root folder")}</button>
        {breadcrumbs.map((f) => (
          <span key={f._id} className="flex min-w-0 items-center gap-2"><span aria-hidden="true" className="text-zinc-400">/</span><button type="button" disabled={busy} aria-current={f._id === folderId ? "page" : undefined} className={`break-all rounded-md px-1.5 py-1 hover:bg-zinc-100 ${f._id === folderId ? "font-medium" : "text-primary"}`} onClick={() => navigate(f._id)}>{f.name}</button></span>
        ))}
      </nav>
      <div className="flex flex-wrap gap-2">
        <label className={`${buttonClass} cursor-pointer focus-within:ring-2 focus-within:ring-primary/40 ${busy || loading ? "pointer-events-none opacity-50" : ""}`}>
          <Upload size={16} />{t("上传文件", "Upload files")}
          <input aria-label={t("上传文件", "Upload files")} type="file" multiple className="sr-only" disabled={busy || loading} onChange={handleUpload} />
        </label>
        <button type="button" className={buttonClass} disabled={busy || loading} onClick={() => setDialog({ type: "createFolder", name: "" })}><Plus size={16} />{t("新建文件夹", "New folder")}</button>
        {currentFolder && folderActions(currentFolder)}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <label className="relative flex-1"><Search size={16} className="absolute left-3 top-3 text-zinc-400" /><input aria-label={t("搜索当前文件夹", "Search this folder")} placeholder={t("搜索此文件夹中的文件和文件夹", "Search files and folders here")} className={`${fieldClass} pl-9`} value={query} disabled={busy} onChange={(e) => { setQuery(e.target.value); setSelected([]); }} /></label>
        <Select ariaLabel={t("文件排序", "Sort files")} className={`${fieldClass} sm:w-40`} value={sort} onChange={setSort} options={[{ id: "name", label: t("名称排序", "Name") }, { id: "updated", label: t("最近修改", "Recently modified") }, { id: "size", label: t("大小从大到小", "Largest first") }]} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy || loading || !files.length} className={buttonClass} onClick={() => setSelected(allSelected ? [] : files.map((f) => f.fileId))}>{allSelected ? t("取消全选", "Deselect all") : t("全选", "Select all")}</button>
        <button type="button" disabled={busy || loading || !files.length} className={buttonClass} onClick={() => setSelected(files.filter((f) => !selected.includes(f.fileId)).map((f) => f.fileId))}>{t("反选", "Invert selection")}</button>
        <span aria-live="polite" className="text-xs text-zinc-500">{loading ? t("加载中…", "Loading…") : t("{files} 个文件 · {folders} 个文件夹", "{files} files · {folders} folders", { files: formatNumber(files.length), folders: formatNumber(folders.length) }) + (selected.length ? t(" · 已选 {count} 个文件", " · {count} selected", { count: formatNumber(selected.length) }) : "")}</span>
      </div>
      {selected.length > 0 && !loading && (
        <div role="group" className="flex flex-wrap gap-2 rounded-xl border border-primary/20 bg-primary/5 p-3" aria-label={t("批量操作", "Bulk actions")}>
          <button type="button" disabled={busy || selected.length > 100} className={buttonClass} onClick={() => download(selected)}><Download size={16} />{t("批量下载", "Download selected")}</button>
          <button type="button" disabled={busy} className={buttonClass} onClick={() => setDialog({ type: "move", ids: selected, target: folderId })}>{t("移动所选", "Move selected")}</button>
          <button type="button" disabled={busy || !projects.length} className={buttonClass} onClick={() => setDialog({ type: "copy", ids: selected, target: "" })}>{t("复制到项目", "Copy to project")}</button>
          <button type="button" disabled={busy} className={`${buttonClass} text-red-600`} onClick={() => openDelete(selected)}>{t("删除所选", "Delete selected")}</button>
          {selected.length > 100 && <p className="w-full text-xs text-zinc-500">{t("一次最多打包下载 100 个文件。", "You can download up to 100 files in one archive.")}</p>}
        </div>
      )}
      <div className="space-y-2" aria-busy={loading || busy}>
        {loading ? <p className="py-8 text-center text-sm text-zinc-500">{t("正在加载文件…", "Loading files…")}</p> : <>
          {folders.map((folder) => (
            <div key={folder._id} className="flex flex-wrap items-center gap-3 rounded-xl border border-zinc-200 p-3 dark:border-zinc-700">
              <button type="button" disabled={busy} onClick={() => navigate(folder._id)} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left hover:text-primary"><Folder size={20} className="shrink-0 text-primary" /><span className="truncate text-sm">{folder.name}</span></button>
              {folderActions(folder)}
            </div>
          ))}
          {files.map((file) => (
            <div key={file.fileId} className={`flex items-center gap-3 rounded-xl border p-3 ${selected.includes(file.fileId) ? "border-primary/40 bg-primary/5" : "border-zinc-200 dark:border-zinc-700"}`}>
              <input aria-label={t("选择 {name}", "Select {name}", { name: file.name })} type="checkbox" className="h-4 w-4 shrink-0 accent-primary" disabled={busy} checked={selected.includes(file.fileId)} onChange={(e) => setSelected((cur) => (e.target.checked ? [...cur, file.fileId] : cur.filter((id) => id !== file.fileId)))} />
              <File size={18} className="hidden shrink-0 text-zinc-400 sm:block" />
              <button type="button" disabled={busy} onClick={() => setDialog({ type: "file", file })} className="min-w-0 flex-1 rounded-lg text-left hover:text-primary">
                <span className="block truncate text-sm" title={file.name}>{file.name}</span>
                <span className="text-xs text-zinc-500">{formatSize(file.size)} · {ownerLabel(file.ownerType)}</span>
                {file.deletionBlockedReason && <span className="block text-xs text-amber-700 dark:text-amber-400">{localizeMessage(file.deletionBlockedReason)}</span>}
              </button>
              <a href={file.url} download={file.name} aria-label={t("下载 {name}", "Download {name}", { name: file.name })} className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800"><Download size={17} /></a>
              <button type="button" disabled={busy} aria-label={t("管理 {name}", "Manage {name}", { name: file.name })} className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800" onClick={() => setDialog({ type: "file", file })}><MoreHorizontal size={18} /></button>
            </div>
          ))}
          {!files.length && !folders.length && <p className="py-10 text-center text-sm text-zinc-500">{query ? t("没有找到匹配的文件或文件夹。", "No matching files or folders.") : t("这里还没有文件，上传文件开始整理。", "This folder is empty. Upload files to get started.")}</p>}
        </>}
      </div>
      {dialog && (
        <ChatSettingsDialog title={t(...TITLES[dialog.type])} onClose={closeDialog} busy={busy}>
          {error && <p role="alert" className="text-sm text-red-500">{localizeMessage(error)}</p>}
          {dialog.type === "file" ? (
            <fieldset disabled={busy} className="space-y-4">
              <p className="break-all font-medium">{dialog.file.name}</p>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <dt className="text-zinc-500">{t("大小", "Size")}</dt><dd>{formatSize(dialog.file.size)}</dd>
                <dt className="text-zinc-500">{t("来源", "Source")}</dt><dd>{ownerLabel(dialog.file.ownerType)}</dd>
                <dt className="text-zinc-500">{t("位置", "Location")}</dt><dd className="break-all">{folderId ? folderPath(folderId) : t("根目录", "Root folder")}</dd>
                {dialog.file.updatedAt && <><dt className="text-zinc-500">{t("修改时间", "Modified")}</dt><dd>{formatDate(dialog.file.updatedAt, { dateStyle: "medium", timeStyle: "short" })}</dd></>}
              </dl>
              {dialog.file.deletionBlockedReason && <p className="text-sm text-amber-700 dark:text-amber-400">{localizeMessage(dialog.file.deletionBlockedReason)}</p>}
              <div className="flex flex-wrap gap-2">
                <a className={buttonClass} href={dialog.file.url} download={dialog.file.name}>{t("下载", "Download")}</a>
                <button type="button" className={buttonClass} onClick={() => setDialog({ type: "rename", file: dialog.file, name: dialog.file.name })}>{t("重命名", "Rename")}</button>
                <button type="button" className={buttonClass} onClick={() => setDialog({ type: "move", ids: [dialog.file.fileId], target: folderId })}>{t("移动", "Move")}</button>
                <button type="button" className={buttonClass} disabled={!projects.length} onClick={() => setDialog({ type: "copy", ids: [dialog.file.fileId], target: "" })}>{t("复制到项目", "Copy to project")}</button>
                {dialog.file.editable && dialog.file.size <= 200000 && <button type="button" disabled={busy} className={buttonClass} onClick={() => openEdit(dialog.file)}>{t("编辑文本", "Edit text")}</button>}
                <button type="button" className={`${buttonClass} text-red-600`} onClick={() => openDelete([dialog.file.fileId])}>{t("删除", "Delete")}</button>
              </div>
            </fieldset>
          ) : (
            <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); saveDialog(); }}>
              {dialog.name !== undefined && <DialogField label={dialog.type.endsWith("Folder") ? t("文件夹名称", "Folder name") : t("文件名称", "File name")}><input autoFocus required maxLength={200} className={fieldClass} value={dialog.name} disabled={busy} onChange={(e) => setDialog({ ...dialog, name: e.target.value })} /></DialogField>}
              {dialog.type === "edit" && <DialogField label={t("文本内容", "Text content")}><textarea required rows={12} className={`${fieldClass} font-mono`} value={dialog.content} disabled={busy} onChange={(e) => setDialog({ ...dialog, content: e.target.value })} /></DialogField>}
              {["move", "moveFolder", "copy"].includes(dialog.type) && (
                <DialogField label={dialog.type === "copy" ? t("目标项目", "Destination project") : t("目标文件夹", "Destination folder")}>
                  <Select className={fieldClass} value={dialog.target} disabled={busy} required={dialog.type === "copy"} onChange={(target) => setDialog({ ...dialog, target })} options={[{ id: "", label: dialog.type === "copy" ? t("请选择项目", "Choose a project") : t("根目录", "Root folder") }, ...(dialog.type === "copy" ? projects : moveFolders).map((item) => ({ id: item._id, label: dialog.type === "copy" ? item.name : folderPath(item._id) }))]} />
                </DialogField>
              )}
              {dialog.type === "delete" && (
                <div className="space-y-3">
                  {dialog.blocked.length > 0 && <>
                    <p className="text-sm text-amber-700 dark:text-amber-400">{t("以下 {count} 个文件需要到原位置删除：", "Delete these {count} files from their original locations:", { count: formatNumber(dialog.blocked.length) })}</p>
                    <ul className="max-h-56 space-y-2 overflow-y-auto rounded-xl border border-amber-200 p-3">{dialog.blocked.map((f) => <li key={f.fileId} className="text-sm"><p className="break-all font-medium">{f.name}</p><p className="text-xs text-zinc-500">{localizeMessage(f.deletionBlockedReason)}</p></li>)}</ul>
                  </>}
                  <p className="text-sm leading-6">{dialog.ids.length ? t("确定永久删除这 {count} 个文件？删除后无法恢复。", "Permanently delete these {count} files? This action is permanent.", { count: formatNumber(dialog.ids.length) }) : t("所选文件均不可在这里删除。", "The selected files must be deleted from their original locations.")}</p>
                </div>
              )}
              {dialog.type === "deleteFolder" && <p className="break-all text-sm leading-6">{t("确定永久删除“{name}”及其中的所有文件和子文件夹？删除后无法恢复。", "Permanently delete “{name}” and all its files and subfolders? This action is permanent.", { name: dialog.folder.name })}</p>}
              <div className="flex justify-end gap-2">
                <button type="button" disabled={busy} className={buttonClass} onClick={closeDialog}>{t("取消", "Cancel")}</button>
                <button disabled={submitDisabled} type="submit" className={`min-h-10 rounded-xl px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 ${dialog.type.startsWith("delete") ? "bg-red-600 text-white hover:bg-red-700" : "btn-primary"}`}>
                  {busy ? t("处理中…", "Processing…") : dialog.type === "delete" ? t("确认删除 {count} 个文件", "Delete {count} files", { count: formatNumber(dialog.ids.length) }) : dialog.type.startsWith("delete") ? t("确认删除", "Delete permanently") : t("保存", "Save")}
                </button>
              </div>
            </form>
          )}
        </ChatSettingsDialog>
      )}
    </div>
  );
}
