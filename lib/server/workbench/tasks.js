import crypto from "node:crypto";
import mongoose from "mongoose";
import Conversation from "@/models/Conversation";
import StoredFile from "@/models/StoredFile";
import WorkspaceDocument from "@/models/WorkspaceDocument";
import WorkbenchTask from "@/models/WorkbenchTask";
import { bindStoredFiles, collectStoredFileIds, deleteStoredFilesByIds } from "@/lib/server/storage/service";
import { assertStoredFilesUnreferenced } from "@/lib/server/storage/references";
import { deleteTaskRecords } from "@/lib/server/conversations/service";
import { getManagedModel } from "@/lib/server/models/service";
import { getAgentMediaSettings } from "@/lib/server/media/settings";
import { createScopedFileQuery, fileToMessagePart } from "./documents.js";
import { withProjectLock } from "./projectLock.js";
import { requireProject } from "./catalog.js";
import { requireObjectId, workbenchError, textField } from "./apiHelpers.js";
import { startWorkbenchRunner, syncTaskConversation } from "./runner.js";
import { WORKBENCH_LIMITS, ACTIVE_TASK_STATUSES } from "./config.js";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export async function ownedTask(userId, id) { if (!await WorkbenchTask.exists({ _id: requireObjectId(id), userId })) throw workbenchError("任务不存在", 404); await syncTaskConversation(id); return WorkbenchTask.findOne({ _id: id, userId }).lean(); }
async function createTaskUnlocked(userId, body) {
  const projectId = body.projectId ? requireObjectId(body.projectId) : null, conversationId = body.conversationId ? requireObjectId(body.conversationId) : null;
  if (projectId) await requireProject(userId, projectId);
  const prompt = textField(body.prompt ?? "", "消息", 16000);
  if (!prompt && !body.attachments?.length) throw workbenchError("请输入消息或上传附件");
  const model = (await getManagedModel()).id;
  if (typeof body.requestId !== "string" || !UUID_V4.test(body.requestId)) throw workbenchError("请求编号无效");
  const mediaSettings = await getAgentMediaSettings();
  if (!mediaSettings || typeof mediaSettings !== "object" || Array.isArray(mediaSettings) || JSON.stringify(mediaSettings).length > 20000) throw workbenchError("媒体设置无效");
  const chatSystemPrompt = textField(body.chatSystemPrompt ?? "", "对话指令", 30000), webSearch = { enabled: body.webSearch?.enabled === true }, attachments = body.attachments ?? [];
  if (!Array.isArray(attachments) || attachments.length > 20 || attachments.some((x) => !x || typeof x.fileId !== "string")) throw workbenchError("附件无效");
  const fingerprint = crypto.createHash("sha256").update(JSON.stringify({ conversationId, projectId, prompt, model, attachments, webSearch, mediaSettings, chatSystemPrompt, parentTaskId: body.parentTaskId, replaceFromMessageId: body.replaceFromMessageId })).digest("hex");
  await startWorkbenchRunner();
  const existing = await WorkbenchTask.findOne({ userId, requestId: body.requestId }).lean();
  if (existing) { if (existing.fingerprint !== fingerprint) throw workbenchError("请求编号已用于其他消息", 409); return { task: existing, conversation: await Conversation.findOne({ _id: existing.conversationId, userId }).lean() }; }
  if (await WorkbenchTask.countDocuments({ userId, status: "queued" }) >= WORKBENCH_LIMITS.maxQueuedPerUser) throw workbenchError("排队消息已达到上限", 429);
  let conv = conversationId ? await Conversation.findOne({ _id: conversationId, userId }).lean() : null;
  if (conversationId && !conv) throw workbenchError("对话不存在", 404);
  if (conv && String(conv.projectId ?? "") !== String(projectId ?? "")) throw workbenchError("对话所属项目不一致", 409);
  if (!conv && body.parentTaskId) throw workbenchError("继续任务时请选择原对话");
  const isNew = !conv;
  if (!conv) conv = (await Conversation.create({ userId, projectId, title: prompt ? prompt.slice(0, 60) : "附件分析", model })).toObject();
  const parentTaskId = body.parentTaskId ? requireObjectId(body.parentTaskId) : null;
  if (parentTaskId && !await WorkbenchTask.exists({ _id: parentTaskId, userId, conversationId: conv._id, status: { $nin: ACTIVE_TASK_STATUSES } })) throw workbenchError("只能继续本对话中已结束的任务");
  const taskId = new mongoose.Types.ObjectId(), userMessageId = crypto.randomUUID(), locked = await Conversation.findOneAndUpdate({ _id: conv._id, userId, activeTaskId: null }, { $set: { activeTaskId: taskId } }, { new: true }).lean();
  if (!locked) throw workbenchError("当前对话正在回复，请先停止或等待完成", 409);
  let created = false, boundTempIds = [];
  try {
    const ids = [...new Set(attachments.map((x) => x.fileId))], scoped = await createScopedFileQuery({ userId, projectId, conversationId: String(conv._id) });
    const files = ids.length ? await StoredFile.find({ userId, fileId: { $in: ids }, $or: [{ ownerType: "temporary" }, scoped] }).lean() : [];
    if (files.length !== ids.length) throw workbenchError("附件不存在或不属于当前对话", 403);
    if (body.replaceFromMessageId && !locked.messages.some((m) => m.id === body.replaceFromMessageId && m.role === "user")) throw workbenchError("要编辑的消息不存在");
    boundTempIds = files.filter((x) => x.ownerType === "temporary").map((x) => x.fileId);
    await bindStoredFiles({ userId, fileIds: boundTempIds, ownerType: "conversation", ownerId: String(conv._id) });
    await WorkspaceDocument.updateMany({ userId, fileId: { $in: boundTempIds } }, { $set: { conversationId: conv._id, projectId } });
    let messages = locked.messages;
    if (body.replaceFromMessageId) {
      const idx = messages.findIndex((x) => x.id === body.replaceFromMessageId && x.role === "user");
      const kept = new Set([...collectStoredFileIds(messages.slice(0, idx)), ...ids]), removedIds = collectStoredFileIds(messages.slice(idx)).filter((f) => !kept.has(f)), taskIds = messages.slice(idx).map((x) => x.taskId).filter(Boolean);
      const reused = files.filter((f) => f.ownerType === "task" && taskIds.some((t) => String(t) === f.ownerId)).map((f) => f.fileId);
      const discarded = await StoredFile.find({ userId, $or: [{ ownerType: "conversation", ownerId: String(conv._id), fileId: { $in: removedIds } }, { ownerType: "task", ownerId: { $in: taskIds.map(String) }, fileId: { $nin: reused } }] }).lean();
      await assertStoredFilesUnreferenced(userId, discarded, { excludeConversationIds: [conv._id], excludeTaskIds: taskIds, remainingConversation: { title: conv.title, messages: messages.slice(0, idx) } });
      await WorkspaceDocument.deleteMany({ userId, conversationId: conv._id, fileId: { $in: removedIds } });
      await deleteStoredFilesByIds({ userId, fileIds: removedIds, ownerType: "conversation", ownerId: String(conv._id) });
      if (reused.length) await Promise.all([StoredFile.updateMany({ userId, fileId: { $in: reused } }, { $set: { ownerType: "conversation", ownerId: String(conv._id) } }), WorkspaceDocument.updateMany({ userId, fileId: { $in: reused } }, { $set: { conversationId: conv._id, projectId } })]);
      await deleteTaskRecords(userId, taskIds);
      messages = messages.slice(0, idx);
    }
    const modelMessageId = crypto.randomUUID(), parts = [...(prompt ? [{ text: prompt }] : []), ...files.map(fileToMessagePart)];
    messages.push({ id: userMessageId, role: "user", content: prompt, type: "parts", parts, createdAt: new Date() }, { id: modelMessageId, role: "model", content: "", taskId, taskStatus: "queued", createdAt: new Date() });
    conv = await Conversation.findOneAndUpdate({ _id: conv._id, userId, activeTaskId: taskId }, { $set: { messages, model, "settings.webSearch": webSearch, updatedAt: new Date() } }, { new: true }).lean();
    const task = (await WorkbenchTask.create({ _id: taskId, userId, projectId, conversationId: conv._id, userMessageId, modelMessageId, prompt, model, parentTaskId, mediaSettings, webSearch, chatSystemPrompt, fingerprint, requestId: body.requestId })).toObject();
    created = true; return { task, conversation: conv };
  } finally {
    if (!created) {
      await Promise.all([
        Conversation.updateOne({ _id: conv._id, userId, activeTaskId: taskId }, { $set: { activeTaskId: null }, $pull: { messages: { $or: [{ taskId }, { id: userMessageId }] } } }),
        StoredFile.updateMany({ userId, fileId: { $in: boundTempIds }, ownerType: "conversation", ownerId: String(conv._id) }, { $set: { ownerType: "temporary", ownerId: null } }),
        WorkspaceDocument.updateMany({ userId, fileId: { $in: boundTempIds }, conversationId: conv._id }, { $set: { conversationId: null, projectId: null } }),
      ]);
      if (isNew) await Conversation.deleteOne({ _id: conv._id, userId, activeTaskId: null, messages: { $size: 0 } });
    }
  }
}
export const createTask = (userId, body) => withProjectLock(userId, "task-creation", () => (body.projectId ? withProjectLock(userId, requireObjectId(body.projectId), () => createTaskUnlocked(userId, body)) : createTaskUnlocked(userId, body)));
