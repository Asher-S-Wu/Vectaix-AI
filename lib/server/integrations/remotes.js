import { spawn } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { registerIntegrationFile } from "./artifacts.js";
import { rcloneExecutable } from "./rclone.mjs";
import { ownedConnection, credentials, REMOTE_PROTO } from "./connections.js";
import { assertPublicUrl, publicAddress } from "../security/publicUrl.mjs";
import { remotePath } from "./policy.mjs";
import { createStoredFile, findOwnedStoredFile, getStoredFileAbsolutePath, deleteStoredFileDocument } from "../storage/service.js";

const PORTS = { sftp: "22", smb: "445", ftp: "21" }, configVal = (v) => { const t = String(v ?? ""); if (/[\r\n\x00]/.test(t)) throw new Error("连接配置包含非法字符"); return t; };
const run = (args, { signal, input, maxBytes = 20971520, env = {}, timeoutMs = 120_000 } = {}) => new Promise((resolve, reject) => {
  const child = spawn(rcloneExecutable(), args, { shell: false, env: { PATH: process.env.PATH, ...env }, stdio: ["pipe", "pipe", "pipe"], signal }), chunks = [];
  let bytes = 0, settled = false;
  const t = setTimeout(() => { child.kill("SIGKILL"); reject(Object.assign(new Error("远端操作超时，未自动重试"), { stopTask: true, code: "EXTERNAL_RESULT_UNKNOWN" })); }, timeoutMs);
  child.stdout.on("data", (c) => { if ((bytes += c.length) > maxBytes) { child.kill("SIGKILL"); reject(new Error("文件或列表超过 20 MB 限制")); } else chunks.push(c); });
  child.stderr.resume();
  child.on("error", () => { clearTimeout(t); settled = true; reject(new Error("远端操作无法启动，请检查服务器 rclone 配置")); });
  child.on("close", (code) => { clearTimeout(t); if (!settled) code === 0 ? resolve(Buffer.concat(chunks)) : reject(Object.assign(new Error("远端操作失败，未自动重试，请检查连接和权限"), { stopTask: true, code: "EXTERNAL_RESULT_UNKNOWN" })); });
  child.stdin.end(input);
});
async function withRemote(userId, connectionId, signal, fn, maxBytes = 20971520) {
  const c = await ownedConnection(userId, connectionId, { secrets: true });
  if (!c.enabled || c.kind === "mcp") throw new Error("远端连接未启用");
  const url = await assertPublicUrl(c.config.url, { protocols: [REMOTE_PROTO[c.kind]] }), addr = await publicAddress(url.hostname), secret = credentials(c), dir = await mkdtemp(path.join(os.tmpdir(), "vrelay-remote-"));
  try {
    const entries = { type: c.kind };
    if (c.kind === "webdav") Object.assign(entries, { url: url.toString(), vendor: "other", user: secret.username || "" });
    else if (c.kind === "s3") Object.assign(entries, { provider: "Other", endpoint: url.toString(), region: c.config.region, access_key_id: secret.accessKeyId, secret_access_key: secret.secretAccessKey, force_path_style: "true" });
    else {
      Object.assign(entries, { host: addr.address, port: url.port || PORTS[c.kind], user: secret.username });
      if (c.kind === "sftp") { if (!secret.knownHosts) throw new Error("SFTP 需要填写服务器 known_hosts 公钥"); entries.shell_type = "none"; entries.known_hosts_file = path.join(dir, "known_hosts"); await writeFile(entries.known_hosts_file, `${configVal(secret.knownHosts).replace(url.hostname, addr.address)}\n`, { mode: 0o600 }); }
      if (c.kind === "ftp") Object.assign(entries, { explicit_tls: "true", disable_tls13: "false", host: url.hostname, disable_epsv: "false" });
      if (c.kind === "smb") entries.domain = secret.domain || "";
    }
    if (secret.password) entries.pass = (await run(["obscure", "-"], { signal, input: configVal(secret.password), maxBytes: 8192 })).toString().trim();
    const config = path.join(dir, "rclone.conf");
    await writeFile(config, `[remote]\n${Object.entries(entries).map(([k, v]) => `${k} = ${configVal(v)}`).join("\n")}\n`, { mode: 0o600 });
    const root = remotePath(c.config.root || ""), target = (p) => `remote:${[root, remotePath(p)].filter(Boolean).join("/")}`, common = ["--config", config, "--retries", "1", "--low-level-retries", "1", "--contimeout", "20s", "--timeout", "60s", "--max-transfer", String(maxBytes), "--disable-http2"], env = {};
    let proxy;
    if (["webdav", "s3", "ftp"].includes(c.kind)) { proxy = await (await import("../browser/proxy.js")).startPublicProxy(c.kind === "ftp" ? { connectPorts: null, allowedHostname: url.hostname } : { allowedHostname: url.hostname }); if (c.kind === "ftp") common.push("--ftp-http-proxy", proxy.url); env.http_proxy = env.https_proxy = env.HTTP_PROXY = env.HTTPS_PROXY = proxy.url; }
    try { return await fn({ target, common, env }); } finally { await proxy?.close(); }
  } finally { await rm(dir, { recursive: true, force: true }); }
}
export const listRemoteFiles = ({ userId, connectionId, path: r = "", signal }) => withRemote(userId, connectionId, signal, async ({ target, common, env }) => JSON.parse((await run(["lsjson", target(r), "--max-depth", "1", ...common], { signal, env })).toString()).map((x) => ({ name: x.Name, path: [r, x.Name].filter(Boolean).join("/"), size: x.Size, isDirectory: x.IsDir, modifiedAt: x.ModTime })));
export const readRemoteFile = ({ userId, connectionId, path: r, signal }) => withRemote(userId, connectionId, signal, ({ target, common, env }) => run(["cat", target(r), ...common], { signal, env }));
export async function uploadRemoteFile({ userId, connectionId, localPath, destinationPath, signal, maxBytes = 20971520 }) {
  if (!remotePath(destinationPath)) throw new Error("请输入目标文件路径");
  return withRemote(userId, connectionId, signal, async ({ target, common, env }) => { await run(["copyto", localPath, target(destinationPath), ...common], { signal, env, timeoutMs: maxBytes > 20971520 ? 900_000 : 120_000 }); return { path: destinationPath }; }, maxBytes);
}
export async function importRemoteFile({ userId, connectionId, path: r, task, signal }) {
  const input = await readRemoteFile({ userId, connectionId, path: r, signal });
  const file = await createStoredFile({ userId, input, originalName: path.basename(r), mimeType: "application/octet-stream", extension: path.extname(r).slice(1), category: "document", kind: task ? "task-artifact" : "library", ownerType: task ? "task" : "library", ownerId: task ? String(task._id) : null });
  try { return await registerIntegrationFile({ userId, task, file, input }); } catch (e) { await deleteStoredFileDocument(file); throw e; }
}
export async function writeRemoteStoredFile({ userId, connectionId, fileId, destinationPath, signal }) {
  const file = await findOwnedStoredFile({ userId, fileId });
  if (!file) throw new Error("文件不存在");
  return uploadRemoteFile({ userId, connectionId, localPath: getStoredFileAbsolutePath(file), destinationPath, signal });
}
