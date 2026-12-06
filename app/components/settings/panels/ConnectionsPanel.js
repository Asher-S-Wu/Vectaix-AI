"use client";
import { useState } from "react";
import { File, Folder } from "lucide-react";
import { useI18n } from "@/lib/client/i18n";
import Select from "@/app/components/common/Select";
import ConfirmModal from "@/app/components/modals/ConfirmModal";
import { apiJson } from "@/lib/client/apiClient";
import { Section, Field, Checkbox, Action, ErrorNotice, usePanelData, inputClass } from "../SettingsUI";

const req = (url, method = "GET", body) => apiJson(url, { method, ...(body === undefined ? {} : { body }) });
const EMPTY = { name: "", kind: "mcp", url: "", root: "", authType: "apiKey", apiKey: "", username: "", password: "", accessKeyId: "", secretAccessKey: "", knownHosts: "", region: "", apiKeyHeader: "Authorization", clientId: "", clientSecret: "" };
const EXAMPLES = { mcp: "https://example.com/mcp", webdav: "https://files.example.com/dav", s3: "https://s3.example.com", sftp: "sftp://files.example.com", smb: "smb://files.example.com", ftp: "ftp://files.example.com" };

export default function ConnectionsPanel() {
  const { t, formatDate, formatNumber } = useI18n();
  const panel = usePanelData("/api/connections", { connections: [] }), connections = panel.data?.connections || [];
  const [notice, setNotice] = useState(""), [draft, setDraft] = useState(EMPTY), [importText, setImportText] = useState("");
  const [files, setFiles] = useState(null), [preview, setPreview] = useState(""), [library, setLibrary] = useState([]);
  const [write, setWrite] = useState({ fileId: "", dest: "", confirmed: false }), [oauthLinks, setOauthLinks] = useState({}), [deleting, setDeleting] = useState(null);

  const run = (task, msg = "") => { setNotice(""); return panel.run(async () => { await task(); await panel.reload(); if (msg) setNotice(msg); }); };
  const edit = (k, v) => setDraft((c) => ({ ...c, [k]: v }));
  const browse = async (id, path = "") => {
    const [d, lib] = await Promise.all([req(`/api/connections/${id}/files?path=${encodeURIComponent(path)}`), req("/api/library")]);
    setFiles({ id, path, items: d.files }); setPreview(""); setLibrary(lib.files); setWrite((c) => ({ ...c, dest: path ? `${path}/` : "", confirmed: false }));
  };
  const addConnection = (e) => {
    e.preventDefault();
    run(async () => {
      const { name, kind, url, root, region, authType, apiKeyHeader, apiKey, username, password, accessKeyId, secretAccessKey, knownHosts, clientId, clientSecret } = draft;
      const clientInformation = clientId ? { client_id: clientId, ...(clientSecret && { client_secret: clientSecret }) } : undefined;
      await req("/api/connections", "POST", { name, kind, config: { url, root, region, authType, apiKeyHeader }, credentials: { apiKey, username, password, accessKeyId, secretAccessKey, knownHosts, ...(clientInformation && { clientInformation }) } });
      setDraft((c) => ({ ...EMPTY, kind: c.kind }));
    }, t("连接已添加", "Connection added"));
  };
  const importCfg = () => run(async () => {
    let parsed;
    try { parsed = JSON.parse(importText); } catch { throw new Error(t("配置不是有效的 JSON，请检查括号和引号。", "The configuration is not valid JSON. Check the brackets and quotes.")); }
    await req("/api/connections", "POST", { import: parsed }); setImportText("");
  }, t("配置已导入", "Configuration imported"));
  const deleteConn = async () => {
    const id = deleting;
    await run(async () => { await req(`/api/connections/${id}`, "DELETE"); if (files?.id === id) setFiles(null); }, t("连接已删除", "Connection deleted"));
    setDeleting(null);
  };
  const delConn = connections.find((x) => x.id === deleting);
  const kindOptions = [["mcp", t("MCP 工具", "MCP tools")], ["webdav", "WebDAV"], ["s3", t("S3 对象存储", "S3 storage")], ["sftp", "SFTP"], ["smb", "SMB"], ["ftp", t("FTP（加密连接）", "FTP (encrypted)")]].map(([id, label]) => ({ id, label }));

  return (
    <fieldset disabled={panel.busy} className="min-w-0 space-y-5">
      <ErrorNotice error={panel.error} />
      {notice && <p role="status" className="text-sm text-primary">{notice}</p>}
      <Section title={t("添加连接", "Add connection")} description={t("连接外部工具和文件夹，选择允许助手使用的工具。调用外部工具或写回文件前会请你确认。", "Connect external tools and folders, then choose which tools your assistant can use. You will be asked to confirm before calling external tools or writing files back.")}>
        <form className="space-y-4" onSubmit={addConnection}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("连接名称", "Connection name")} value={draft.name} onChange={(e) => edit("name", e.target.value)} required maxLength={100} />
            <Field label={t("连接类型", "Connection type")}><Select className={inputClass} value={draft.kind} onChange={(v) => edit("kind", v)} options={kindOptions} /></Field>
          </div>
          <Field label={t("连接地址", "Connection URL")} value={draft.url} onChange={(e) => edit("url", e.target.value)} placeholder={t("例如 {url}", "For example, {url}", { url: EXAMPLES[draft.kind] })} required />
          {draft.kind === "mcp" ? <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("认证方式", "Authentication")}><Select className={inputClass} value={draft.authType} onChange={(v) => edit("authType", v)} options={[{ id: "apiKey", label: t("API 密钥", "API key") }, { id: "oauth", label: t("网页登录授权（OAuth）", "Sign in to authorize (OAuth)") }, { id: "none", label: t("无需认证", "No authentication") }]} /></Field>
              {draft.authType === "apiKey" && <Field label={t("密钥类型", "API key type")}><Select className={inputClass} value={draft.apiKeyHeader} onChange={(v) => edit("apiKeyHeader", v)} options={[{ id: "Authorization", label: t("Bearer 密钥", "Bearer token") }, { id: "X-API-Key", label: t("X-API-Key 密钥", "X-API-Key header") }]} /></Field>}
            </div>
            {draft.authType === "apiKey" && <Field label={t("API 密钥", "API key")} type="password" autoComplete="new-password" value={draft.apiKey} onChange={(e) => edit("apiKey", e.target.value)} />}
            {draft.authType === "oauth" && (
              <details className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-700">
                <summary className="cursor-pointer text-sm font-medium">{t("填写服务商提供的客户端信息（如需要）", "Enter client details from your provider, if required")}</summary>
                <div className="mt-3 grid gap-4 sm:grid-cols-2">
                  <Field label={t("客户端编号（Client ID）", "Client ID")} value={draft.clientId} onChange={(e) => edit("clientId", e.target.value)} />
                  <Field label={t("客户端密钥（选填）", "Client secret (optional)")} type="password" autoComplete="new-password" value={draft.clientSecret} onChange={(e) => edit("clientSecret", e.target.value)} />
                </div>
              </details>
            )}
          </> : <>
            <Field label={t("限定文件夹", "Allowed folder")} hint={t("S3 请填写 bucket/文件夹。", "For S3, use bucket/folder.")} value={draft.root} onChange={(e) => edit("root", e.target.value)} />
            <div className="grid gap-4 sm:grid-cols-2">
              {draft.kind === "s3" ? <>
                <Field label={t("访问密钥 ID", "Access key ID")} autoComplete="off" value={draft.accessKeyId} onChange={(e) => edit("accessKeyId", e.target.value)} />
                <Field label={t("访问密钥", "Secret access key")} type="password" autoComplete="new-password" value={draft.secretAccessKey} onChange={(e) => edit("secretAccessKey", e.target.value)} />
                <Field label={t("区域", "Region")} value={draft.region} onChange={(e) => edit("region", e.target.value)} />
              </> : <>
                <Field label={t("用户名", "Username")} autoComplete="off" value={draft.username} onChange={(e) => edit("username", e.target.value)} />
                <Field label={t("密码", "Password")} type="password" autoComplete="new-password" value={draft.password} onChange={(e) => edit("password", e.target.value)} />
              </>}
            </div>
            {draft.kind === "sftp" && <Field label={t("服务器公钥", "Server public key")} hint={t("从 known_hosts 中复制该服务器的记录。", "Copy this server's entry from known_hosts.")}><textarea className={inputClass} rows={3} value={draft.knownHosts} onChange={(e) => edit("knownHosts", e.target.value)} /></Field>}
          </>}
          <Action type="submit" primary disabled={panel.busy || !draft.name.trim() || !draft.url.trim()}>{t("添加连接", "Add connection")}</Action>
        </form>
        <details className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-700">
          <summary className="cursor-pointer text-sm font-medium">{t("从 MCP 配置导入", "Import MCP configuration")}</summary>
          <div className="mt-3 space-y-3">
            <textarea aria-label={t("MCP 配置", "MCP configuration")} className={`${inputClass} min-h-28 font-mono text-xs`} placeholder={t('{"mcpServers":{"我的工具":{"url":"https://example.com/mcp"}}}', '{"mcpServers":{"My tool":{"url":"https://example.com/mcp"}}}')} value={importText} onChange={(e) => setImportText(e.target.value)} />
            <Action disabled={panel.busy || !importText.trim()} onClick={importCfg}>{t("导入配置", "Import configuration")}</Action>
          </div>
        </details>
      </Section>
      {connections.map((conn) => (
        <section key={conn.id} className="min-w-0 space-y-4 rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-700 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0"><h3 className="break-words font-semibold">{conn.name}</h3><p className="mt-1 break-all text-xs text-zinc-500">{conn.config.url}</p>{conn.testedAt && <p className="mt-1 text-xs text-primary">{t("最近测试成功：{date}", "Last tested: {date}", { date: formatDate(conn.testedAt, { dateStyle: "medium", timeStyle: "short" }) })}</p>}</div>
            <Checkbox checked={conn.enabled} onChange={(enabled) => run(() => req(`/api/connections/${conn.id}`, "PATCH", { enabled }))}>{t("启用", "Enabled")}</Checkbox>
          </div>
          <div className="flex flex-wrap gap-2">
            {conn.config.authType === "oauth" && <Action onClick={() => run(async () => { const r = await req(`/api/connections/${conn.id}/oauth`, "POST"); if (r.authorizationUrl) setOauthLinks((l) => ({ ...l, [conn.id]: r.authorizationUrl })); })}>{t("网页登录授权", "Sign in to authorize")}</Action>}
            {oauthLinks[conn.id] && <a href={oauthLinks[conn.id]} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center rounded-xl border border-primary/40 px-4 text-sm font-medium text-primary hover:bg-primary/10">{t("前往授权页面", "Open authorization page")}</a>}
            <Action onClick={() => run(() => req(`/api/connections/${conn.id}/test`, "POST"), t("连接测试成功", "Connection test passed"))}>{t("测试连接", "Test connection")}</Action>
            {conn.kind !== "mcp" && <Action onClick={() => run(() => browse(conn.id))}>{t("浏览文件", "Browse files")}</Action>}
            <Action danger onClick={() => setDeleting(conn.id)}>{t("删除", "Delete")}</Action>
          </div>
          {conn.tools?.length > 0 && (
            <div className="divide-y divide-zinc-100 border-t border-zinc-100">
              {conn.tools.map((tool) => (
                <Checkbox key={tool.name} className="gap-3 py-3 text-sm" inputCls="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={tool.enabled === true} onChange={(enabled) => run(() => req(`/api/connections/${conn.id}`, "PATCH", { tools: [{ name: tool.name, enabled }] }))}>
                  <span className="min-w-0"><span className="block break-words font-medium">{tool.title || tool.name}</span>{tool.description && <span className="mt-0.5 block text-xs leading-5 text-zinc-500">{tool.description}</span>}</span>
                </Checkbox>
              ))}
            </div>
          )}
          {Boolean(conn.resources?.length || conn.prompts?.length) && <p className="text-xs text-zinc-500">{t("{resources} 份资料，{prompts} 个提示模板", "{resources} resources, {prompts} prompt templates", { resources: formatNumber(conn.resources?.length || 0), prompts: formatNumber(conn.prompts?.length || 0) })}</p>}
        </section>
      ))}
      {files && (
        <section className="min-w-0 space-y-3 rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-700 sm:p-6">
          <div className="flex items-center justify-between gap-3"><h3 className="min-w-0 break-all font-semibold">/{files.path}</h3><Action onClick={() => setFiles(null)}>{t("关闭", "Close")}</Action></div>
          {files.path && <Action onClick={() => run(() => browse(files.id, files.path.split("/").slice(0, -1).join("/")))}>{t("上一级", "Parent folder")}</Action>}
          {!files.items.length && <p className="text-sm text-zinc-500">{t("这个文件夹是空的。", "This folder is empty.")}</p>}
          <ul className="divide-y divide-zinc-100">
            {files.items.map((item) => (
              <li className="flex flex-wrap items-center gap-2 py-2" key={item.path}>
                <span className="flex min-w-0 flex-1 items-center gap-2 text-sm">{item.isDirectory ? <Folder size={16} className="shrink-0 text-primary" /> : <File size={16} className="shrink-0 text-zinc-500" />}<span className="break-all">{item.name}</span></span>
                {item.isDirectory ? <Action onClick={() => run(() => browse(files.id, item.path))}>{t("打开", "Open")}</Action> : <>
                  <Action onClick={() => run(async () => setPreview((await req(`/api/connections/${files.id}/files?read=true&path=${encodeURIComponent(item.path)}`)).text))}>{t("查看文本", "View text")}</Action>
                  <Action onClick={() => run(() => req(`/api/connections/${files.id}/files`, "POST", { action: "import", path: item.path }), t("已导入到文件库：{name}", "Imported to your library: {name}", { name: item.name }))}>{t("导入", "Import")}</Action>
                </>}
              </li>
            ))}
          </ul>
          <details className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-700">
            <summary className="cursor-pointer text-sm font-medium">{t("将文件写回远端", "Write a file to remote storage")}</summary>
            <div className="mt-3 space-y-3">
              <Select ariaLabel={t("选择要写回的文件", "Choose a file to write")} value={write.fileId} onChange={(fileId) => setWrite((c) => ({ ...c, fileId, confirmed: false }))} options={[{ id: "", label: t("从文件库选择文件", "Choose a file from your library") }, ...library.map((f) => ({ id: f.fileId, label: f.name }))]} />
              <Field label={t("远端完整文件路径", "Full remote file path")} value={write.dest} onChange={(e) => setWrite((c) => ({ ...c, dest: e.target.value, confirmed: false }))} />
              <Checkbox className="gap-2 text-sm" inputCls="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={write.confirmed} onChange={(confirmed) => setWrite((c) => ({ ...c, confirmed }))}>{t("我确认写入此路径，并覆盖同名文件", "I confirm writing to this path and replacing any file with the same name")}</Checkbox>
              <Action primary disabled={panel.busy || !write.confirmed || !write.fileId || !write.dest} onClick={() => run(async () => { await req(`/api/connections/${files.id}/files`, "POST", { action: "write", fileId: write.fileId, destinationPath: write.dest, confirmed: true }); await browse(files.id, files.path); }, t("文件已写回远端", "File written to remote storage"))}>{t("写回远端", "Write to remote")}</Action>
            </div>
          </details>
          {preview && <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-zinc-100 p-3 text-xs">{preview}</pre>}
        </section>
      )}
      <ConfirmModal open={Boolean(delConn)} onClose={() => setDeleting(null)} onConfirm={deleteConn} danger confirmText={t("删除", "Delete")} title={t("删除连接", "Delete connection")} message={t("删除“{name}”？助手将无法再使用这个连接。", "Delete “{name}”? Your assistant will no longer be able to use it.", { name: delConn?.name || "" })} />
    </fieldset>
  );
}
