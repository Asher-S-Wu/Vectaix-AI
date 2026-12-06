import UserConnection from "@/models/UserConnection";
import UserSettings from "@/models/UserSettings";
import { findOwnedStoredFile, readStoredFileBuffer } from "../storage/service.js";
import { ownedConnection } from "./connections.js";
import { connectMcp } from "./mcp.js";
import { listRemoteFiles, readRemoteFile, importRemoteFile, writeRemoteStoredFile, uploadRemoteFile } from "./remotes.js";
import { browserAction, closeBrowser, prepareBrowserAction } from "../browser/service.js";
import { withApproval, invalidateTaskApprovals } from "../workbench/approvals.js";

const obj = (properties, required) => ({ type: "object", properties, additionalProperties: false, ...(required ? { required } : {}) });
const loadReviewFile = async (userId, fileId) => { const f = await findOwnedStoredFile({ userId, fileId }); if (!f || f.size > 20971520) throw new Error("文件不存在或超过 20 MB"); return { name: f.originalName, mimeType: f.mimeType, input: await readStoredFileBuffer(f) }; };

export async function registerIntegrationTools({ registry, task, signal, assertActive }) {
  const perms = (await UserSettings.findOne({ userId: task.userId }).lean())?.permissions || {}, conns = perms.externalTools ? await UserConnection.find({ userId: task.userId, enabled: true }).lean() : [];
  const withMcp = async (cid, check, errMsg, run) => {
    await assertActive();
    const cur = await ownedConnection(task.userId, cid, { secrets: true });
    if (!cur.enabled || !check(cur)) throw new Error(errMsg);
    const client = await connectMcp(cur, { signal });
    try { return await run(client); } finally { await client.close(); }
  };
  for (const conn of conns) {
    const cid = String(conn._id), prefix = `ext_${cid}`;
    if (conn.kind === "mcp") {
      for (const tool of conn.tools.filter((x) => x.enabled)) registry.add({
        permission: "externalTools", sensitiveArguments: true, sensitiveResult: true,
        definition: { name: `${prefix}_${conn.tools.indexOf(tool)}`, description: `${conn.name}: ${tool.description || tool.name}`, parameters: tool.inputSchema || obj({}) },
        execute: (args, { callId }) => withApproval({ task, tool: `${conn.name} / ${tool.name}`, args, callId, signal, assertActive }, (approved) => withMcp(cid, (c) => c.tools.some((x) => x.name === tool.name && x.enabled), "连接或工具已停用", async (client) => {
          try { return await client.callTool({ name: tool.name, arguments: approved }, undefined, { signal, timeout: 120_000 }); }
          catch { throw Object.assign(new Error("外部工具未返回确定结果，未自动重试，请核实外部系统"), { stopTask: true, code: "EXTERNAL_RESULT_UNKNOWN" }); }
        })),
      });
      const addMcpRead = (suffix, desc, params, label, check, errMsg, call) => registry.add({
        permission: "externalTools", sensitiveArguments: true, sensitiveResult: true, definition: { name: `${prefix}_${suffix}`, description: desc, parameters: params },
        execute: async (args, { callId } = {}) => { await assertActive(); const cur = await ownedConnection(task.userId, cid, { secrets: true }); if (!cur.enabled || !check(cur, args)) throw new Error(errMsg); return withApproval({ task, tool: `${conn.name} / ${label}`, args, callId, signal, assertActive }, (approved) => withMcp(cid, (c) => check(c, approved), errMsg, (client) => call(client, approved))); },
      });
      if (conn.resources.length) addMcpRead("resource", `读取 ${conn.name} 的已公布资料。可用 URI: ${conn.resources.map((x) => x.uri).join(", ").slice(0, 5000)}`, obj({ uri: { type: "string", enum: conn.resources.map((x) => x.uri) } }, ["uri"]), "读取资料", (c, a) => c.resources.some((r) => r.uri === a.uri), "连接或资料已停用", (client, a) => client.readResource({ uri: a.uri }, { signal }));
      if (conn.prompts.length) addMcpRead("prompt", `读取 ${conn.name} 的提示模板`, obj({ name: { type: "string", enum: conn.prompts.map((x) => x.name) }, arguments: { type: "object", additionalProperties: { type: "string" } } }, ["name"]), "提示模板", (c, a) => c.prompts.some((p) => p.name === a.name), "连接或提示模板已停用", (client, a) => client.getPrompt(a, { signal }));
    } else registry.add({
      permission: "externalTools", sensitiveResult: true,
      definition: { name: `${prefix}_files`, description: `访问远端文件夹「${conn.name}」。list 列出目录，read 读取文本，import 导入文件，write 将工作文件写回远端（需用户确认）。`, parameters: obj({ action: { type: "string", enum: ["list", "read", "import", "write"] }, path: { type: "string", maxLength: 1024 }, fileId: { type: "string" } }, ["action", "path"]) },
      execute: async (args, { callId }) => {
        const common = { userId: task.userId, connectionId: cid, path: args.path, signal };
        if (args.action !== "write") {
          await assertActive();
          if (args.action === "list") return { files: await listRemoteFiles(common) };
          if (args.action === "read") return { text: (await readRemoteFile(common)).toString("utf8").slice(0, 80000) };
          return args.action === "import" ? { file: await importRemoteFile({ ...common, task }) } : writeRemoteStoredFile({ ...common, fileId: args.fileId, destinationPath: args.path });
        }
        return withApproval({ task, tool: `写回 ${conn.name}`, args, callId, signal, assertActive, reviewFile: await loadReviewFile(task.userId, args.fileId) }, async (v, { snapshotPath }) => { await assertActive(); return uploadRemoteFile({ userId: task.userId, connectionId: cid, localPath: snapshotPath, destinationPath: v.path, signal }); });
      },
    });
  }
  if (perms.browser) {
    registry.add({
      permission: "browser", sensitiveArguments: true, sensitiveResult: true,
      definition: {
        name: "browser",
        description: "使用独立浏览器浏览公开网站。先 observe 获取元素编号，再 click/fill。涉及点击、填表、上传、下载及打开网页均需用户确认；登录密码与验证码请用户在设置中的浏览器面板手动完成。下载请选择文件直链，单个文件最多20 MB。最多三个标签页。禁止执行任意脚本。",
        parameters: obj({
          action: { type: "string", enum: ["navigate", "new_tab", "observe", "screenshot", "click", "fill", "scroll", "upload", "download", "close_tab"] },
          url: { type: "string" }, tabId: { type: "string" }, element: { type: "integer", minimum: 0, maximum: 159 },
          text: { type: "string", maxLength: 10000 }, amount: { type: "number", minimum: -3000, maximum: 3000 }, fileId: { type: "string" },
        }, ["action"]),
      },
      execute: async (args, { callId }) => {
        if (["observe", "screenshot", "scroll", "close_tab"].includes(args.action)) { await assertActive(); return browserAction({ userId: task.userId, taskId: task._id, task, action: args, signal }); }
        const frozen = await prepareBrowserAction({ userId: task.userId, taskId: task._id, action: args, signal });
        const reviewFile = args.action === "upload" ? await loadReviewFile(task.userId, args.fileId) : undefined;
        try {
          return await withApproval({ task, tool: "浏览器操作", args: { ...args, reviewPage: frozen.review }, callId, signal, assertActive, reviewFile }, async (action, { snapshotPath }) => {
            await assertActive();
            return browserAction({ userId: task.userId, taskId: task._id, task, action, signal, frozen, uploadPath: snapshotPath });
          });
        } finally { await frozen.target?.dispose(); }
      },
    });
  }
}
export const cleanupIntegrationTask = async (task) => { try { await invalidateTaskApprovals(task._id); } finally { await closeBrowser(task.userId, { taskId: task._id }); } };
