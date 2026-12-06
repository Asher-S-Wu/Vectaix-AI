import Conversation from "@/models/Conversation";
import WorkbenchTask from "@/models/WorkbenchTask";
import UserSettings from "@/models/UserSettings";

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi;

async function fileReferences(userId, { excludeConversationIds = [], excludeTaskIds = [], remainingConversation = null } = {}) {
  const [conversations, tasks, settings] = await Promise.all([
    Conversation.find({ userId, _id: { $nin: excludeConversationIds } }).select("title messages").lean(),
    WorkbenchTask.find({ userId, _id: { $nin: excludeTaskIds } }).select("artifacts output mediaTasks prompt").lean(),
    UserSettings.findOne({ userId }).select("avatarFileId assistant").lean(),
  ]);
  if (remainingConversation) conversations.push(remainingConversation);
  const refs = new Map();
  const add = (v, label, nextStep) => { for (const m of JSON.stringify(v ?? "").matchAll(UUID_RE)) { const id = m[0].toLowerCase(); if (!refs.has(id)) refs.set(id, { label, nextStep }); } };
  for (const c of conversations) add(c.messages, `对话“${c.title}”`, "请先到该对话移除附件或删除引用消息");
  for (const t of tasks) add({ artifacts: t.artifacts, output: t.output, mediaTasks: t.mediaTasks }, `任务“${t.prompt?.slice(0, 60) || t._id}”`, "请先在对应对话删除引用该文件的任务回复");
  add(settings, "个人资料或助手头像", "请先在设置中更换或移除头像");
  return refs;
}

export const referencedFileIds = async (userId) => new Set((await fileReferences(userId)).keys());
export async function assertStoredFilesUnreferenced(userId, files, options) {
  if (!files.length) return;
  const refs = await fileReferences(userId, options), file = files.find((i) => refs.has(i.fileId));
  if (!file) return;
  const { label, nextStep } = refs.get(file.fileId);
  throw Object.assign(new Error(`“${file.originalName}”正被${label}使用，${nextStep}`), { status: 409 });
}
