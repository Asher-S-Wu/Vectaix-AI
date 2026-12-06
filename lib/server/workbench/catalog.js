import WorkspaceProject from "@/models/WorkspaceProject";
import WorkspaceDocument from "@/models/WorkspaceDocument";
import StoredFile from "@/models/StoredFile";
import WorkbenchTask from "@/models/WorkbenchTask";
import Conversation from "@/models/Conversation";
import { deleteStoredFilesByOwner } from "@/lib/server/storage/service";
import { assertStoredFilesUnreferenced } from "@/lib/server/storage/references";
import { deleteTaskRecords } from "@/lib/server/conversations/service";
import { withProjectLock } from "./projectLock.js";
import { requireObjectId, workbenchError } from "./apiHelpers.js";
import { ACTIVE_TASK_STATUSES } from "./config.js";

export { listEnabledSkills } from "@/lib/server/skills/service";

export async function requireProject(userId, projectId) {
  requireObjectId(projectId);
  const project = await WorkspaceProject.findOne({ _id: projectId, userId });
  if (!project) throw workbenchError("项目不存在", 404);
  return project;
}

export const deleteProjectForUser = (userId, id) => withProjectLock(userId, "task-creation", () => withProjectLock(userId, id, async () => {
  const project = await requireProject(userId, id), projectId = project._id;
  if (await WorkbenchTask.exists({ userId, projectId, status: { $in: ACTIVE_TASK_STATUSES } })) throw workbenchError("项目仍有进行中的任务，请先停止任务", 409);
  const taskIds = (await WorkbenchTask.find({ userId, projectId, conversationId: null }).select("_id").lean()).map((t) => t._id);
  const files = await StoredFile.find({ userId, $or: [{ ownerType: "project", ownerId: String(projectId) }, { ownerType: "task", ownerId: { $in: taskIds.map(String) } }] }).lean();
  await assertStoredFilesUnreferenced(userId, files, { excludeTaskIds: taskIds });
  await deleteStoredFilesByOwner({ userId, ownerType: "project", ownerId: String(projectId) });
  await deleteTaskRecords(userId, taskIds);
  await Promise.all([WorkbenchTask.updateMany({ userId, projectId }, { $set: { projectId: null } }), WorkspaceDocument.updateMany({ userId, projectId }, { $set: { projectId: null } }), Conversation.updateMany({ userId, projectId }, { $set: { projectId: null } }), WorkspaceProject.deleteOne({ _id: projectId, userId })]);
  return { success: true };
}));
