import { createHash } from "node:crypto";
import UserSettings from "@/models/UserSettings";
import WorkbenchTask from "@/models/WorkbenchTask";
import { closeBrowser } from "@/lib/server/browser/service";
import { stopRemoteBackupTransfers } from "@/lib/server/backups/service";
import { bindStoredFiles, buildStoredFileUrl, deleteStoredFileDocument, findOwnedStoredFile } from "@/lib/server/storage/service";
import { ACTIVE_TASK_STATUSES } from "@/lib/server/workbench/config";
import { normalizeFileId } from "@/lib/shared/fileIds";
import { validatePreferences, DEFAULT_ASSISTANT, DEFAULT_APPEARANCE, DEFAULT_PERMISSIONS } from "@/lib/shared/preferences.mjs";

const AVATARS = ["cat", "rabbit", "bear", "fox", "panda", "koala", "penguin", "bird"];
const serialize = (s) => { const item = typeof s?.toObject === "function" ? s.toObject() : s; return { ...item, avatar: item.avatarFileId ? buildStoredFileUrl(item.avatarFileId) : `/avatars/${AVATARS[createHash("sha256").update(String(item.userId)).digest().readUInt32BE(0) % AVATARS.length]}.svg` }; };
const checkPrompt = ({ name, content }, requireId, promptId) => {
  if (requireId && !promptId) throw new Error("promptId, name and content are required");
  if (!name || !content) throw new Error("Name and content are required");
  if (typeof name !== "string" || name.length > 50) throw new Error("Name must be a string and cannot exceed 50 characters");
  if (typeof content !== "string" || content.length > 10000) throw new Error("Content must be a string and cannot exceed 10000 characters");
};
const optStr = (v, field, max) => { if (v === undefined) return undefined; if (v === null) return ""; if (typeof v !== "string") throw new Error(`${field} must be a string`); if (v.length > max) throw new Error(`${field} cannot exceed ${max} characters`); return v; };
async function bindAvatar(userId, fileId, label) { const f = await findOwnedStoredFile({ userId, fileId }); if (!f || f.category !== "image" || f.kind !== "avatar") throw new Error(`${label}不存在或无权访问`); await bindStoredFiles({ userId, fileIds: [fileId], ownerType: "avatar", ownerId: userId }); }

export const getUserSettings = async (userId) => serialize((await UserSettings.findOne({ userId })) || { userId, systemPrompts: [], avatarFileId: null, nickname: "", chatSystemPrompt: "", assistant: { ...DEFAULT_ASSISTANT }, appearance: { ...DEFAULT_APPEARANCE }, permissions: { ...DEFAULT_PERMISSIONS } });
export const addUserPrompt = async (userId, { name, content }) => (checkPrompt({ name, content }), serialize(await UserSettings.findOneAndUpdate({ userId }, { $push: { systemPrompts: { name, content } }, $set: { updatedAt: Date.now() }, $inc: { __v: 1 } }, { upsert: true, new: true, runValidators: true })));
export async function deleteUserPrompt(userId, promptId) {
  const s = await UserSettings.findOne({ userId });
  if (!s) throw new Error("Settings not found");
  if (!s.systemPrompts.some((p) => p._id.toString() === promptId)) throw new Error("Prompt not found");
  s.systemPrompts = s.systemPrompts.filter((p) => p._id.toString() !== promptId); s.updatedAt = Date.now(); await s.save();
  return serialize(s);
}
export async function updateUserPrompt(userId, { promptId, name, content }) {
  checkPrompt({ name, content }, true, promptId);
  const s = await UserSettings.findOne({ userId });
  if (!s) throw new Error("Settings not found");
  const p = s.systemPrompts?.id?.(promptId);
  if (!p) throw new Error("Prompt not found");
  p.name = String(name); p.content = String(content); s.updatedAt = Date.now(); await s.save();
  return serialize(s);
}
export async function updateUserProfileSettings(userId, body = {}) {
  const prefs = validatePreferences(body), chatSystemPrompt = optStr(body.chatSystemPrompt, "chatSystemPrompt", 10000), nickname = optStr(body.nickname, "nickname", 50);
  if (body.avatarFileId === undefined && chatSystemPrompt === undefined && nickname === undefined && !Object.keys(prefs).length) throw new Error("No settings to update");
  const s = await UserSettings.findOneAndUpdate({ userId }, { $setOnInsert: { userId } }, { upsert: true, new: true, runValidators: true }), stale = [];
  if (prefs.assistant?.avatarFileId) await bindAvatar(userId, prefs.assistant.avatarFileId, "助手头像");
  if (prefs.assistant?.avatarFileId !== undefined && s.assistant.avatarFileId && s.assistant.avatarFileId !== prefs.assistant.avatarFileId) stale.push(s.assistant.avatarFileId);
  for (const [k, v] of Object.entries(prefs)) s[k] = { ...s[k], ...v };
  if (body.avatarFileId !== undefined) {
    const id = body.avatarFileId === null ? null : normalizeFileId(body.avatarFileId);
    if (body.avatarFileId !== null && !id) throw new Error("头像文件无效");
    if (id) await bindAvatar(userId, id, "头像文件");
    if (s.avatarFileId && s.avatarFileId !== id) stale.push(s.avatarFileId);
    s.avatarFileId = id;
  }
  if (chatSystemPrompt !== undefined) s.chatSystemPrompt = chatSystemPrompt;
  if (nickname !== undefined) s.nickname = nickname;
  s.updatedAt = Date.now(); await s.save();
  for (const id of new Set(stale)) if (id !== s.avatarFileId && id !== s.assistant?.avatarFileId) await deleteStoredFileDocument(await findOwnedStoredFile({ userId, fileId: id }));
  if (prefs.permissions?.externalTools === false) stopRemoteBackupTransfers(userId);
  if (prefs.permissions && Object.values(prefs.permissions).includes(false)) {
    const tasks = await WorkbenchTask.find({ userId, status: { $in: ACTIVE_TASK_STATUSES } }).select("_id status").lean();
    if (tasks.length) {
      await WorkbenchTask.updateMany({ userId, _id: { $in: tasks.map((t) => t._id) } }, { $set: { stopRequested: true } });
      const { signalTaskStop, syncTaskConversation } = await import("@/lib/server/workbench/runner");
      for (const t of tasks) { signalTaskStop(t._id); if (t.status === "queued") { await WorkbenchTask.updateOne({ _id: t._id, status: "queued" }, { $set: { status: "stopped", finishedAt: new Date(), error: "使用权限已更改，任务已停止" } }); await syncTaskConversation(t._id); } }
    }
  }
  if (prefs.permissions?.browser === false) await closeBrowser(userId);
  return serialize(s);
}
