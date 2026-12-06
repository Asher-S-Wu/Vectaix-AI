import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readdir, lstat, readFile, realpath } from "node:fs/promises";
import mongoose from "mongoose";
import { getStorageRoot } from "@/lib/server/storage/config";
import { workbenchError } from "@/lib/server/workbench/apiHelpers";
import { assetPath } from "./archive.mjs";

const executeFile = promisify(execFile), SAFE_ENV = /^(PATH|SystemRoot|ComSpec|TEMP|TMP|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|HTTPS_PROXY|HTTP_PROXY|NO_PROXY|SSL_CERT_FILE|SSL_CERT_DIR)$/i;
export const SKILLS_CLI_VERSION = "1.7.4";
export function normalizeSkillSource(value) {
  if (typeof value !== "string" || value.length > 500) throw workbenchError("请填写公开 GitHub 仓库地址");
  let src = value.trim();
  if (/[\\%]/.test(src) || src.split("/").some((p) => p === "." || p === "..")) throw workbenchError("仓库地址包含无效路径");
  if (/^[a-zA-Z0-9][\w.-]*\/[a-zA-Z0-9][\w.-]*$/.test(src)) src = `https://github.com/${src}`;
  let url; try { url = new URL(src); } catch { throw workbenchError("请填写 owner/repo 或公开 GitHub 仓库地址"); }
  const parts = url.pathname.replace(/\/$/, "").split("/").slice(1);
  if (url.protocol !== "https:" || url.hostname !== "github.com" || url.port || url.username || url.password || url.search || url.hash || parts.length < 2 || parts.some((p) => !/^[a-zA-Z0-9][\w.-]*$/.test(p)) || (parts.length > 2 && (parts[2] !== "tree" || parts.length < 4))) throw workbenchError("请使用公开 GitHub 仓库或 tree 目录地址");
  parts[0] = parts[0].toLowerCase(); parts[1] = parts[1].replace(/\.git$/, "").toLowerCase();
  return `https://github.com/${parts.join("/")}`;
}
export const validateSkillSlug = (v) => { if (typeof v !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(v)) throw workbenchError("技能名称仅使用字母、数字、点、短横线和下划线"); return v; };
export const skillWorkspace = (src) => path.join(getStorageRoot(), "skills", crypto.createHash("sha256").update(normalizeSkillSource(src)).digest("hex"));
export async function withSkillOperation(action) {
  const col = mongoose.connection.collection("platform_operation_locks"), token = crypto.randomUUID(), now = new Date();
  try { await col.findOneAndUpdate({ _id: "skills", expiresAt: { $lte: now } }, { $set: { token, expiresAt: new Date(now.getTime() + 300_000) } }, { upsert: true }); }
  catch (e) { if (e.code === 11000) throw workbenchError("另一个技能操作正在进行，请完成后再操作", 409); throw e; }
  try { return await action(); } finally { await col.deleteOne({ _id: "skills", token }); }
}
export async function runSkillsCli(args, workspace) {
  await mkdir(workspace, { recursive: true });
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => SAFE_ENV.test(k))), CI: "1", NO_COLOR: "1", DISABLE_TELEMETRY: "1", GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null" };
  try {
    const { stdout, stderr } = await executeFile(process.execPath, [path.join(process.cwd(), "node_modules", "skills", "bin", "cli.mjs"), ...args], { cwd: workspace, env, shell: false, windowsHide: true, timeout: 120_000, maxBuffer: 1024 * 1024 });
    return `${stdout}\n${stderr}`.trim().replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").slice(-16000);
  } catch (e) {
    if (e.killed || e.code === "ETIMEDOUT") throw workbenchError("Skills CLI 执行超过 2 分钟，请检查仓库连接后重试", 504);
    console.error("[Skills CLI] Command failed", { command: args[0], code: e.code });
    throw workbenchError("Skills CLI 操作失败，请检查仓库地址、技能名称和服务器的 Git 配置", 502);
  }
}
export async function readInstalledSkills(workspace) {
  const root = path.join(workspace, ".agents", "skills"); let canonRoot;
  try { canonRoot = await realpath(root); } catch (e) { if (e.code === "ENOENT") throw workbenchError("技能安装目录缺失，请检查源仓库和技能名称"); throw e; }
  const relRoot = path.relative(await realpath(workspace), canonRoot);
  if (relRoot.startsWith("..") || path.isAbsolute(relRoot)) throw workbenchError("技能目录超出专用工作空间");
  const skills = []; let bytes = 0, count = 0;
  for (const folder of await readdir(root, { withFileTypes: true })) {
    if (!folder.isDirectory() || folder.isSymbolicLink()) throw workbenchError("技能安装目录包含异常文件或链接");
    const slug = validateSkillSlug(folder.name), files = new Map();
    const walk = async (dir, prefix = "") => {
      for (const e of await readdir(dir, { withFileTypes: true })) {
        if (++count > 1000) throw workbenchError("技能包最多包含 1000 个文件和目录");
        const rel = assetPath(`${prefix}${e.name}`), abs = path.join(dir, e.name), info = await lstat(abs);
        if (info.isSymbolicLink()) throw workbenchError("技能文件应使用实际文件，请移除符号链接");
        const within = path.relative(canonRoot, await realpath(abs));
        if (within.startsWith("..") || path.isAbsolute(within)) throw workbenchError("技能文件超出安装目录");
        if (info.isDirectory()) { await walk(abs, `${rel}/`); continue; }
        if (!info.isFile() || info.size > 8 * 1024 * 1024 || (bytes += info.size) > 50 * 1024 * 1024) throw workbenchError("技能包总计最多 50 MB，单个附件最多 8 MB");
        files.set(rel, await readFile(abs));
      }
    };
    await walk(path.join(root, slug));
    if (!files.has("SKILL.md")) throw workbenchError(`技能 ${slug} 缺少 SKILL.md`);
    skills.push({ slug, files });
  }
  return skills;
}
