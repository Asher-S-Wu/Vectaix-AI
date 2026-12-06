import UserSettings from "@/models/UserSettings";
import WorkbenchTask from "@/models/WorkbenchTask";
import WorkbenchTaskEvent from "@/models/WorkbenchTaskEvent";
import StoredFile from "@/models/StoredFile";
import { estimateChatInputTokens } from "@/lib/server/chat/tokenEstimation";
import { createSkillToolHandlers, readSkillAsset } from "@/lib/server/skills/service";
import { getManagedModel } from "@/lib/server/models/service";
import { listLibrary, readText, updateFile } from "@/lib/server/files/service";
import { findOwnedStoredFile, readStoredFileBuffer } from "@/lib/server/storage/service";
import { ensureDeepSeekFile } from "@/lib/server/deepseek/files";
import { searchDeepSeekWeb, fetchDeepSeekPage } from "@/lib/server/deepseek/api";
import { compileToolSchema } from "./toolSchema.mjs";
import { listEnabledSkills } from "./catalog.js";
import { validatePlan, contextBudget } from "./plan.mjs";
import { listProjectFiles, createTaskArtifact, createScopedFileQuery } from "./documents.js";
import { appendTaskEvent } from "./events.js";

export const textParameter = (description) => ({ type: "string", description });
const intParam = (description) => ({ type: "integer", description });
export const defineTaskTool = (name, description, properties, execute) => ({
  definition: { name, description, parameters: { type: "object", properties, required: Object.keys(properties), additionalProperties: false } },
  execute,
});
const REASONS = {
  APPROVAL_REJECTED: "你拒绝了本次操作，未执行提交", APPROVAL_EXPIRED: "确认超过5分钟，未执行提交",
  EXTERNAL_RESULT_UNKNOWN: "外部服务没有返回明确结果，已停止且未重试", APPROVAL_TARGET_CHANGED: "确认期间操作目标发生变化，未执行提交",
  INVALID_TOOL_ARGUMENTS: "工具参数格式错误", TOOL_FAILED: "工具未能完成，请检查输入资料、目标和连接权限",
};
const UPDATE_PLAN_SCHEMA = {
  type: "object", additionalProperties: false, required: ["steps"],
  properties: {
    steps: {
      type: "array", minItems: 1, maxItems: 12,
      items: { type: "object", required: ["id", "title", "status"], additionalProperties: false, properties: { id: { type: "string" }, title: { type: "string" }, status: { type: "string", enum: ["pending", "in_progress", "completed"] } } },
    },
  },
};

export async function createTaskTools(task, signal, assertActive, modelSnapshot, connection) {
  const userId = String(task.userId), projectId = task.projectId ? String(task.projectId) : null, conversationId = String(task.conversationId);
  let compactNext = false, needsCompact = false;
  const validators = new Map(), attachments = new Map(), modelConfig = modelSnapshot || await getManagedModel();
  const queue = (id) => attachments.get(id) ?? attachments.set(id, { images: [], files: [] }).get(id);
  const prepareAttachments = (messages, cid = "main") => {
    const { images, files } = queue(cid);
    if (images.length) messages.push({ role: "user", content: images.splice(0).map((i) => ({ type: "input_image", image_url: `data:${i.mimeType};base64,${i.data}`, detail: "auto" })) });
    if (files.length) messages.push({ role: "user", content: files.splice(0) });
    return messages;
  };
  const skillHandlers = async () => createSkillToolHandlers({ enabledSkillIds: (await listEnabledSkills(userId, { conversationId })).map((s) => String(s._id)) });
  const saveArtifact = async (args) => {
    await assertActive();
    const file = await createTaskArtifact({ userId, projectId, conversationId, taskId: String(task._id), ...args });
    await WorkbenchTask.updateOne({ _id: task._id }, { $push: { artifacts: file } });
    await appendTaskEvent(task, "artifact", `已生成 ${file.name}`, file);
    return file;
  };
  const checkpoint = defineTaskTool(
    "save_progress", "整理当前任务进度。当资料较多时保存目标、已经确认的事实与来源、产物编号、未完成事项。不要遗漏用户要求。",
    { summary: textParameter("完整但简洁的进度摘要，最多12000字") },
    async ({ summary }) => {
      if (!summary.trim() || summary.length > 12000) throw new Error("进度摘要长度无效");
      await WorkbenchTask.updateOne({ _id: task._id }, { $set: { summary } });
      compactNext = summary; needsCompact = false;
      return { saved: true };
    },
  );
  const entries = [
    {
      definition: { name: "update_plan", description: "制定或更新多步骤任务的执行计划。复杂任务先规划，完成每一步后更新状态，交付前检查成果。", parameters: UPDATE_PLAN_SCHEMA },
      execute: async ({ steps }) => {
        const plan = validatePlan(steps);
        await WorkbenchTask.updateOne({ _id: task._id }, { $set: { plan } });
        await appendTaskEvent(task, "plan", "执行计划已更新", { plan });
        return { plan };
      },
    },
    defineTaskTool("list_documents", "列出当前项目可以读取的资料", {}, () => listProjectFiles({ userId, projectId, conversationId })),
    defineTaskTool("read_document", "将当前对话、项目或资料库中的文档载入 DeepSeek，结合原文及图表阅读分析。可在回答中引用文件名和页码。", { fileId: textParameter("文件编号") }, async ({ fileId }) => {
      const file = await StoredFile.findOne({ ...(await createScopedFileQuery({ userId, projectId, conversationId })), fileId, category: "document" });
      if (!file) throw new Error("当前对话无法读取此文档");
      return { kind: "document", name: file.originalName, fileId: await ensureDeepSeekFile({ file, userId, signal, connection }) };
    }),
    defineTaskTool("list_library", "列出当前账号共享资料和文件夹，可按文件编号读取资料。folderId为空表示根目录。", { folderId: textParameter("文件夹编号或空字符串") }, ({ folderId }) => listLibrary(userId, folderId || null)),
    defineTaskTool("read_file", "读取当前账号的文本资料。PDF、Word和表格使用read_document分页阅读。", { fileId: textParameter("文件编号") }, async ({ fileId }) => ({ content: await readText(userId, fileId) })),
    defineTaskTool("edit_file", "按用户要求编辑当前账号的文本资料，不执行文件。", { fileId: textParameter("文件编号"), content: textParameter("完整新文本") }, ({ fileId, content }) => updateFile(userId, fileId, { content })),
    defineTaskTool("load_skill", "读取当前对话已启用的技能及配套资料目录，使用前必须先读取。", { skillId: textParameter("技能编号") }, async (args) => (await skillHandlers()).load_skill(args)),
    defineTaskTool("read_skill_file", "读取已启用技能中的文本资料或脚本源码。执行脚本使用 run_skill_script（需要管理员启用沙盒），图片使用 read_skill_image。", { skillId: textParameter("技能编号"), path: textParameter("资料的相对路径") }, async (args) => (await skillHandlers()).read_skill_file(args)),
    defineTaskTool("read_skill_image", "查看已启用技能中的PNG或JPEG图片。", { skillId: textParameter("技能编号"), path: textParameter("图片的相对路径") }, async ({ skillId, path }) => {
      await (await skillHandlers()).load_skill({ skillId });
      const asset = await readSkillAsset(skillId, path), mimeType = /\.png$/i.test(path) ? "image/png" : /\.jpe?g$/i.test(path) ? "image/jpeg" : null;
      if (!mimeType || asset.size > 5 * 1024 * 1024) throw new Error("只能查看5 MB以内的PNG或JPEG图片");
      return { kind: "image", path, mimeType, data: Buffer.from(asset.data).toString("base64") };
    }),
    defineTaskTool("create_report", "生成并保存Word或Markdown报告。内容需真实引用资料来源。", { name: textParameter("文件名"), format: textParameter("docx或md"), content: textParameter("报告正文，以Markdown段落组织") }, (args) => {
      if (!["docx", "md"].includes(args.format)) throw new Error("报告格式无效");
      return saveArtifact(args);
    }),
    defineTaskTool("create_table", "生成Excel或CSV表格。columnsJson是列标题JSON数组，rowsJson是二维基础值JSON数组。禁止公式和脚本。", { name: textParameter("文件名"), format: textParameter("xlsx或csv"), columnsJson: textParameter("列标题JSON"), rowsJson: textParameter("二维数据JSON") }, ({ name, format, columnsJson, rowsJson }) => {
      if (!["xlsx", "csv"].includes(format)) throw new Error("表格格式无效");
      return saveArtifact({ name, format, columns: JSON.parse(columnsJson), rows: JSON.parse(rowsJson) });
    }),
    defineTaskTool("read_task_step", "读取此前执行步骤的完整结果，用于整理上下文后继续核对资料。", { seq: intParam("步骤序号"), offset: intParam("字符起始位置，从0开始"), limit: intParam("返回字符数，1到12000") }, async ({ seq, offset, limit }) => {
      const ev = await WorkbenchTaskEvent.findOne({ taskId: task._id, userId, seq }).lean();
      if (!ev) throw new Error("步骤不存在");
      if (offset < 0 || limit < 1 || limit > 12000) throw new Error("步骤分页参数无效");
      const s = JSON.stringify(ev.data);
      return { seq, content: s.slice(offset, offset + limit), total: s.length, nextOffset: offset + limit < s.length ? offset + limit : null };
    }),
    checkpoint,
    ...(task.webSearch?.enabled === true ? [
      defineTaskTool("deepseek_search", "使用 DeepSeek 搜索实时公开网页，返回真实来源、标题和摘要。需要最新信息时必须实际调用；可用 site: 限定官方网站。搜索词最多128个字符。", { query: textParameter("具体搜索词") }, async ({ query }) => {
        const res = await searchDeepSeekWeb(query, { connection, signal }), sources = res.results.map((i) => ({ title: i.title, url: i.url }));
        if (sources.length) await WorkbenchTask.updateOne({ _id: task._id, userId }, { $addToSet: { citations: { $each: sources } } });
        return { results: res.results };
      }),
      defineTaskTool("deepseek_fetch", "使用 DeepSeek 阅读公开网页的正文。传入搜索结果或用户提供的真实网址，结合正文核实信息并引用该来源。", { url: textParameter("完整公开网页网址") }, async ({ url }) => {
        const res = await fetchDeepSeekPage(url, { connection, signal });
        if (res.content) await WorkbenchTask.updateOne({ _id: task._id, userId }, { $addToSet: { citations: { url: res.url, title: res.title } } });
        return { url: res.url, title: res.title, content: res.content.slice(0, 50000), truncated: res.content.length > 50000 };
      }),
    ] : []),
  ];

  return {
    add(entry) {
      if (entries.some((i) => i.definition.name === entry.definition.name)) throw new Error("工具名称重复");
      validators.set(entry, compileToolSchema(entry.definition.parameters));
      entries.push(entry);
    },
    definitions: () => (needsCompact ? [checkpoint] : entries).map((x) => x.definition),
    prepareAttachments,
    async prepareMessages(messages) {
      if (compactNext) {
        messages = [...messages.filter((m) => m.role === "system"), { role: "user", content: `${task.prompt}\n\n已保存的任务进度：\n${compactNext}` }];
        compactNext = false;
        await appendTaskEvent(task, "context", "已整理任务上下文");
      }
      prepareAttachments(messages);
      needsCompact = estimateChatInputTokens({ inputPayload: messages }) > contextBudget(modelConfig);
      return messages;
    },
    async execute(call, { contextId = "main" } = {}) {
      await assertActive();
      const { images, files } = queue(contextId), entry = entries.find((x) => x.definition.name === call.name);
      if (!entry || (needsCompact && entry !== checkpoint)) throw new Error("当前工具不可用");
      const args = JSON.parse(call.arguments);
      if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("工具参数格式无效");
      (validators.get(entry) ?? validators.set(entry, compileToolSchema(entry.definition.parameters)).get(entry))(args);
      if (entry.permission && (await UserSettings.findOne({ userId }).select("permissions").lean())?.permissions?.[entry.permission] !== true) throw new Error("该工具的使用权限已关闭");
      await appendTaskEvent(task, "tool_start", entry.definition.description.split("。")[0], { callId: call.id, tool: call.name, ...(!entry.sensitiveArguments ? { arguments: args } : {}) });
      try {
        let result = await entry.execute(args, { callId: call.id });
        const needImg = () => { if (!modelConfig.nativeInputs.includes("image")) throw new Error("当前模型不支持查看图片"); };
        if (result?.kind === "document") { files.push({ type: "input_file", file_id: result.fileId }); result = { name: result.name, loaded: true }; }
        if (result?.kind === "image") { needImg(); images.push({ mimeType: result.mimeType, data: result.data }); result = { kind: "image", path: result.path, loaded: true }; }
        if (Array.isArray(result?.content) && result.content.some((p) => p.type === "image")) {
          needImg();
          result = { ...result, content: result.content.map((p) => { if (p.type !== "image") return p; if (p.data.length > 7 * 1024 * 1024) throw new Error("工具返回的图片超过5 MB"); images.push({ mimeType: p.mimeType, data: p.data }); return { type: "text", text: "工具图片已加载" }; }) };
        }
        if (call.name === "browser" && result.file?.category === "image" && modelConfig.nativeInputs.includes("image")) {
          const f = await findOwnedStoredFile({ userId, fileId: result.file.fileId });
          if (f && f.size <= 5 * 1024 * 1024) images.push({ mimeType: f.mimeType, data: (await readStoredFileBuffer(f)).toString("base64") });
        }
        const ev = await appendTaskEvent(task, "tool_result", "步骤已完成", { callId: call.id, tool: call.name, result: entry.sensitiveResult ? { private: true } : result, success: true });
        const s = JSON.stringify(result);
        if (s.length <= 18000) return s;
        return JSON.stringify({
          preview: s.slice(0, 18000), ...(!entry.sensitiveResult ? { fullResultStep: ev.seq } : {}),
          instruction: entry.sensitiveResult ? "结果已截断，请缩小查询范围。" : "此预览被截断，使用read_task_step查询记录；文档请使用read_document分页读取。",
        });
      } catch (error) {
        const message = entry.sensitiveResult && !error.stopTask ? "外部操作失败，请检查连接或操作目标" : error.message;
        const code = Object.hasOwn(REASONS, error.code) ? error.code : error.name === "SyntaxError" ? "INVALID_TOOL_ARGUMENTS" : "TOOL_FAILED";
        await appendTaskEvent(task, "tool_result", `步骤失败：${message}`, { callId: call.id, tool: call.name, error: message, success: false, code, safeFailureReason: REASONS[code] });
        if (entry.sensitiveResult) error.message = message;
        throw error;
      }
    },
  };
}
