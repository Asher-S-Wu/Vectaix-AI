import path from "node:path";
import StoredFile from "@/models/StoredFile";
import SkillAsset from "@/models/SkillAsset";
import { requireSkill } from "@/lib/server/skills/service";
import { createScopedFileQuery } from "@/lib/server/workbench/documents";
import { defineTaskTool } from "@/lib/server/workbench/tools";
import { createStoredFile, deleteStoredFileDocument, readStoredFileBuffer } from "@/lib/server/storage/service";
import { inspectUploadedFile } from "@/lib/server/storage/fileInspection";
import { registerIntegrationFile } from "@/lib/server/integrations/artifacts";
import { getSandboxConnection } from "./settings.js";
import { createSandboxSession } from "./runtime.js";

const WORKSPACE = "/home/user/work", MAX_FILE = 20 * 1024 * 1024, MAX_BATCH = 50 * 1024 * 1024, SCRIPT_EXT = new Set(["py", "sh", "bash", "js", "mjs", "cjs"]);
const MIME = { pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", csv: "text/csv", txt: "text/plain", md: "text/markdown", json: "application/json", html: "text/html", svg: "image/svg+xml", zip: "application/zip", py: "text/plain", js: "text/javascript" };
const relFileSchema = { type: "string", minLength: 1, maxLength: 500 };
const filesSchema = { type: "array", maxItems: 10, description: "复制到工作目录的输入文件，path 为相对路径；无需新增输入时传空数组。", items: { type: "object", properties: { fileId: { type: "string" }, path: relFileSchema }, required: ["fileId", "path"], additionalProperties: false } };
const outputsSchema = { type: "array", maxItems: 10, uniqueItems: true, items: relFileSchema, description: "运行成功后要交付的文件相对路径，自动保存到对话；只需计算结果时传空数组。" };
const relativePath = (v) => { if (typeof v !== "string" || !v || v.length > 500 || v.includes("\\") || v.startsWith("/") || /[\x00-\x1f:]/.test(v) || v.split("/").some((p) => !p || p === "." || p === "..")) throw new Error("请使用沙盒工作目录内的相对文件路径"); return v; };

export async function registerSandboxTools({ registry, task, signal, assertActive }, { createSession = createSandboxSession } = {}) {
  const config = await getSandboxConnection();
  let sessionPromise;
  const cleanup = async () => { const s = await sessionPromise?.catch(() => null); if (s) await s.close(); };
  if (!config) return cleanup;
  const userId = String(task.userId), uploadedSkills = new Set(), session = () => (sessionPromise ??= createSession({ config, signal }));
  async function execute({ files, outputs }, run) {
    await assertActive();
    for (const o of outputs) relativePath(o);
    const sandbox = await session();
    if (files.length) {
      const scope = await createScopedFileQuery({ userId, conversationId: String(task.conversationId), projectId: task.projectId ? String(task.projectId) : null });
      let total = 0;
      for (const input of files) {
        await assertActive();
        const dest = `${WORKSPACE}/${relativePath(input.path)}`, file = await StoredFile.findOne({ ...scope, fileId: input.fileId });
        if (!file) throw new Error("沙盒输入文件不在当前资料范围内");
        if (file.size > MAX_FILE || (total += file.size) > MAX_BATCH) throw new Error("沙盒文件每个最多 20 MB，每批最多 50 MB");
        await sandbox.writeFiles([{ path: dest, data: await readStoredFileBuffer(file) }]);
      }
    }
    const result = await run(sandbox), artifacts = [];
    await assertActive();
    if (result.exitCode === 0 && outputs.length) {
      const pending = []; let total = 0;
      for (const o of outputs) {
        const dest = `${WORKSPACE}/${relativePath(o)}`, info = await sandbox.statFile(dest);
        if (info.type !== "file" || info.size <= 0) throw new Error("请选择有内容的沙盒输出文件");
        if (info.size > MAX_FILE || (total += info.size) > MAX_BATCH) throw new Error("沙盒文件每个最多 20 MB，每批最多 50 MB");
        pending.push({ dest, size: info.size });
      }
      for (const { dest, size } of pending) {
        await assertActive();
        const input = Buffer.from(await sandbox.readFile(dest));
        if (input.length !== size) throw new Error("沙盒输出文件发生变化，请完成写入后再导出");
        await assertActive();
        const name = path.posix.basename(dest), extension = path.posix.extname(name).slice(1).toLowerCase() || "bin", media = inspectUploadedFile(input, extension);
        const file = await createStoredFile({ userId, input, originalName: name, extension, mimeType: media?.mimeType || MIME[extension] || "application/octet-stream", category: media?.category || "document", kind: "task-artifact", ownerType: "task", ownerId: String(task._id) });
        try { artifacts.push(await registerIntegrationFile({ userId, task, file, input })); } catch (e) { await deleteStoredFileDocument(file); throw e; }
      }
    }
    return { ...result, workspace: WORKSPACE, files: artifacts };
  }
  registry.add(defineTaskTool("run_python", "在独立云端沙盒执行 Python，处理数据、计算或生成文件。工作目录为 /home/user/work，同一任务的文件持续保留，每次调用是新进程。网络关闭，使用环境预装的库；错误会返回供你修正。outputs 中的文件会直接交付用户。", { code: { type: "string", minLength: 1, maxLength: 200000, description: "完整 Python 代码；输入和输出路径相对于 /home/user/work。" }, files: filesSchema, outputs: outputsSchema }, (args) => execute(args, (s) => s.runPython(args.code))));
  registry.add(defineTaskTool("run_skill_script", "在云端运行管理员启用技能中的 Python、Bash 或 Node.js 脚本。先 load_skill 阅读用法。技能目录作为进程工作目录，传入和交付文件使用 /home/user/work 下的绝对路径。配套资料会一起上传，网络关闭，使用环境预装依赖。", {
    skillId: { type: "string", description: "已启用技能编号" }, path: { ...relFileSchema, description: "技能包内的脚本路径，例如 scripts/run.py" },
    args: { type: "array", maxItems: 64, items: { type: "string", maxLength: 4096 }, description: "逐项传递的脚本参数，无参数时传空数组。工作文件路径以 /home/user/work/ 开头。" }, files: filesSchema, outputs: outputsSchema,
  }, async (args) => {
    const scriptPath = relativePath(args.path);
    if (!SCRIPT_EXT.has(path.posix.extname(scriptPath).slice(1).toLowerCase())) throw new Error("技能脚本请选择 Python、Bash 或 Node.js 文件");
    const skill = await requireSkill(args.skillId);
    if (!skill.enabled) throw new Error("管理员已停用此技能");
    const dir = `/home/user/skills/${skill._id}/${skill.revision}`;
    return execute(args, async (sandbox) => {
      if (!uploadedSkills.has(dir)) {
        const assets = await SkillAsset.find({ skillId: skill._id, revision: skill.revision });
        if (!assets.some((a) => a.path === scriptPath)) throw new Error("技能附件不存在");
        const uploads = [{ path: `${dir}/SKILL.md`, data: skill.content }, ...assets.map((a) => ({ path: `${dir}/${relativePath(a.path)}`, data: Buffer.from(a.data) }))];
        if (uploads.reduce((sum, f) => sum + Buffer.byteLength(f.data), 0) > MAX_BATCH) throw new Error("技能文件总大小超过 50 MB");
        await sandbox.writeFiles(uploads); uploadedSkills.add(dir);
      } else if (!await SkillAsset.exists({ skillId: skill._id, revision: skill.revision, path: scriptPath })) throw new Error("技能附件不存在");
      return sandbox.runScript({ path: `${dir}/${scriptPath}`, args: args.args, cwd: dir });
    });
  }));
  return cleanup;
}
