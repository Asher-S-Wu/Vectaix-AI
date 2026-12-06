import mongoose from "mongoose";
import Conversation from "@/models/Conversation";
import WorkbenchTask from "@/models/WorkbenchTask";
import WorkbenchTaskEvent from "@/models/WorkbenchTaskEvent";
import WorkspaceDocument from "@/models/WorkspaceDocument";
import StoredFile from "@/models/StoredFile";
import { assertStoredFilesUnreferenced } from "@/lib/server/storage/references";
import { withProjectLock } from "@/lib/server/workbench/projectLock";
import { workbenchError } from "@/lib/server/workbench/apiHelpers";
import { requireProject } from "@/lib/server/workbench/catalog";
import { sanitizeConversationBody, sanitizeThinkingTimeline } from "@/lib/server/conversations/sanitize";
import { bindStoredFiles, collectStoredFileIds, deleteStoredFilesByIds, deleteStoredFilesByOwner } from "@/lib/server/storage/service";

export const isValidConversationId = (id) => mongoose.isValidObjectId(id);
export const getConversationForUser = (id, userId) => Conversation.findOne({ _id: id, userId }).lean();
export async function deleteTaskRecords(userId, taskIds) {
  if (!taskIds.length) return;
  const files = await StoredFile.find({ userId, ownerType: "task", ownerId: { $in: taskIds.map(String) } }).select("fileId").lean();
  await WorkspaceDocument.deleteMany({ userId, fileId: { $in: files.map((x) => x.fileId) } });
  for (const tid of taskIds) await deleteStoredFilesByOwner({ userId, ownerType: "task", ownerId: String(tid) });
  await Promise.all([WorkbenchTaskEvent.deleteMany({ userId, taskId: { $in: taskIds } }), WorkbenchTask.deleteMany({ userId, _id: { $in: taskIds } })]);
}
export const deleteConversationForUser = (id, userId) => withProjectLock(userId, "task-creation", async () => {
  const conv = await Conversation.findOne({ _id: id, userId }).lean();
  if (!conv) return;
  if (conv.activeTaskId) throw workbenchError("请先停止当前回复，再删除对话", 409);
  const taskIds = (await WorkbenchTask.find({ userId, conversationId: id }).select("_id").lean()).map((t) => t._id);
  const files = await StoredFile.find({ userId, $or: [{ ownerType: "conversation", ownerId: id }, { ownerType: "task", ownerId: { $in: taskIds.map(String) } }] }).lean();
  await assertStoredFilesUnreferenced(userId, files, { excludeConversationIds: [id], excludeTaskIds: taskIds });
  await deleteTaskRecords(userId, taskIds);
  await WorkspaceDocument.deleteMany({ userId, conversationId: id });
  await deleteStoredFilesByOwner({ userId, ownerType: "conversation", ownerId: id });
  await Conversation.deleteOne({ _id: id, userId, activeTaskId: null });
});
export const updateConversationForUser = (id, userId, body) => withProjectLock(userId, "task-creation", async () => {
  const cur = await Conversation.findOne({ _id: id, userId }).select("title model messages projectId activeTaskId");
  if (!cur) return null;
  const { projectId, deleteMessageId, ...rest } = body;
  if (cur.activeTaskId && (Object.hasOwn(body, "messages") || Object.hasOwn(body, "projectId") || deleteMessageId)) throw workbenchError("请先停止当前回复，再修改对话内容", 409);
  if (Object.hasOwn(body, "messages") && cur.messages.some((m) => m.taskId)) throw workbenchError("请通过消息操作修改此对话，避免覆盖已保存的回复", 409);
  if (deleteMessageId) {
    if (Object.keys(body).length !== 1 || typeof deleteMessageId !== "string") throw workbenchError("删除消息参数无效");
    const idx = cur.messages.findIndex((m) => m.id === deleteMessageId);
    if (idx < 0) throw workbenchError("消息不存在", 404);
    const removed = cur.messages.splice(idx, cur.messages[idx].role === "user" && cur.messages[idx + 1]?.role === "model" ? 2 : 1);
    const taskIds = removed.map((m) => m.taskId).filter(Boolean), kept = new Set(collectStoredFileIds(cur.messages)), removedIds = collectStoredFileIds(removed).filter((f) => !kept.has(f));
    const files = await StoredFile.find({ userId, $or: [{ ownerType: "task", ownerId: { $in: taskIds.map(String) } }, { ownerType: "conversation", ownerId: id, fileId: { $in: removedIds } }] }).lean();
    await assertStoredFilesUnreferenced(userId, files, { excludeConversationIds: [id], excludeTaskIds: taskIds, remainingConversation: { title: cur.title, messages: cur.messages } });
    await deleteTaskRecords(userId, taskIds);
    await WorkspaceDocument.deleteMany({ userId, conversationId: id, fileId: { $in: removedIds } });
    await deleteStoredFilesByIds({ userId, fileIds: removedIds, ownerType: "conversation", ownerId: id });
    cur.updatedAt = new Date(); await cur.save();
    return Conversation.findOne({ _id: id, userId });
  }
  const update = sanitizeConversationBody(rest), prevIds = collectStoredFileIds(cur.messages), nextIds = Array.isArray(update.messages) ? new Set(collectStoredFileIds(update.messages)) : null;
  if (nextIds) {
    const files = await StoredFile.find({ userId, ownerType: "conversation", ownerId: id, fileId: { $in: prevIds.filter((f) => !nextIds.has(f)) } }).lean();
    await assertStoredFilesUnreferenced(userId, files, { excludeConversationIds: [id], remainingConversation: { title: cur.title, messages: update.messages } });
    await bindStoredFiles({ userId, fileIds: [...nextIds], ownerType: "conversation", ownerId: id });
  }
  if (Object.hasOwn(body, "projectId")) {
    if (projectId !== null) await requireProject(userId, projectId);
    update.projectId = projectId;
    await Promise.all([WorkbenchTask.updateMany({ userId, conversationId: id }, { $set: { projectId } }), WorkspaceDocument.updateMany({ userId, conversationId: id }, { $set: { projectId } })]);
  }
  if (!Object.keys(update).length) return Conversation.findOne({ _id: id, userId });
  const updated = await Conversation.findOneAndUpdate({ _id: id, userId }, { $set: update }, { new: true });
  if (updated && nextIds) await deleteStoredFilesByIds({ userId, fileIds: prevIds.filter((f) => !nextIds.has(f)), ownerType: "conversation", ownerId: id });
  return updated;
});
export async function updateConversationMessageTimeline(id, userId, { messageId, thinkingTimeline }) {
  const mid = typeof messageId === "string" ? messageId.trim() : "";
  if (!mid || mid.length > 128) throw new Error("messageId invalid");
  return Boolean(await Conversation.findOneAndUpdate({ _id: id, userId, activeTaskId: null, messages: { $elemMatch: { id: mid, role: "model", taskId: null } } }, { $set: { "messages.$[m].thinkingTimeline": sanitizeThinkingTimeline(thinkingTimeline) } }, { new: true, arrayFilters: [{ "m.id": mid, "m.role": "model" }] }).select("_id"));
}
