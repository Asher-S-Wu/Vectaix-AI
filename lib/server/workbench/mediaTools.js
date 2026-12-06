import crypto from "node:crypto";
import { Readable } from "node:stream";
import WorkbenchTask from "@/models/WorkbenchTask";
import StoredFile from "@/models/StoredFile";
import { getModelConnection } from "@/lib/server/models/service";
import { generateDeepSeekSpeech } from "@/lib/server/deepseek/voice";
import { generateImage } from "@/lib/media/server/operations/image";
import { editImage } from "@/lib/media/server/operations/imageEdit";
import { beginMediaWriteLease, endMediaWriteLease } from "@/lib/media/server/userOperationLeases";
import { findOwnedStoredFile, readStoredFileBuffer, createStoredFileReadStream, createStoredFileFromWebStream, buildStoredFileUrl } from "@/lib/server/storage/service";
import { getImageModelConfig, validateImageOptions, validateImageReferences } from "@/lib/media/shared/models";
import { getImageFeature, resolveImageServiceConfig } from "@/lib/media/server/imageService";
import { withProjectLock } from "./projectLock.js";
import { createScopedFileQuery } from "./documents.js";
import { appendTaskEvent } from "./events.js";
import { defineTaskTool, textParameter } from "./tools.js";

function opUuid(taskId, callId) {
  if (typeof callId !== "string" || !callId) throw new Error("媒体工具缺少调用编号");
  const h = crypto.createHash("sha256").update(`${taskId}:${callId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
const checkCap = async (s, fields, resolve) => (!s || fields.some((f) => s[f] == null) ? { available: false, reason: "管理员尚未配置完整参数" } : resolve().then(() => ({ available: true }), () => ({ available: false, reason: "服务器尚未配置此媒体服务" })));

const saveMediaArtifact = ({ task, fileId, name, operationId, signal, assertActive, imageIndex }) => withProjectLock(String(task.userId), "task-creation", async () => {
  const userId = String(task.userId), taskId = String(task._id);
  await assertActive();
  const file = await findOwnedStoredFile({ userId, fileId }), safeName = typeof name === "string" ? name.trim().replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 180) : "";
  if (!file) throw new Error("媒体结果文件不存在");
  if (!safeName) throw new Error("请提供结果名称");
  const claimField = imageIndex === undefined ? "artifactClaimed" : `imageArtifactClaims.${imageIndex}`, fileField = imageIndex === undefined ? "artifactFileId" : `imageArtifactFileIds.${imageIndex}`;
  if ((await WorkbenchTask.updateOne({ _id: task._id, userId, mediaTasks: { $elemMatch: { operationId, [claimField]: { $ne: true } } } }, { $set: { [`mediaTasks.$.${claimField}`]: true } })).modifiedCount !== 1) {
    const reg = await WorkbenchTask.findOne({ _id: task._id, userId }).select("mediaTasks artifacts").lean(), m = reg?.mediaTasks.find((x) => x.operationId === operationId);
    const art = reg?.artifacts.find((i) => i.fileId === (imageIndex === undefined ? m?.artifactFileId : m?.imageArtifactFileIds?.[imageIndex]));
    if (art) return art;
    throw new Error("该媒体结果的登记未完成，请检查任务记录");
  }
  await assertActive();
  const lease = await beginMediaWriteLease(userId); let copied;
  try {
    copied = await createStoredFileFromWebStream({ userId, input: Readable.toWeb(createStoredFileReadStream(file)), originalName: safeName.endsWith(`.${file.extension}`) ? safeName : `${safeName}.${file.extension}`, mimeType: file.mimeType, extension: file.extension, category: file.category, kind: `media-${file.category}`, ownerType: "task", ownerId: taskId, maxBytes: file.size, signal, mediaWriteLease: lease, assertWriteCommitAllowed: assertActive });
    if (file.videoDuration != null) { copied.videoDuration = file.videoDuration; await copied.save(); }
  } finally { await endMediaWriteLease(lease); }
  const res = { fileId: copied.fileId, name: copied.originalName, mimeType: copied.mimeType, size: copied.size, url: buildStoredFileUrl(copied.fileId), extension: copied.extension, category: copied.category };
  await WorkbenchTask.updateOne({ _id: task._id, "mediaTasks.operationId": operationId }, { $push: { artifacts: res }, $set: { [`mediaTasks.$.${fileField}`]: copied.fileId } });
  await appendTaskEvent(task, "artifact", `已生成 ${res.name}`, res);
  return res;
});

export async function registerMediaTools({ registry, task, signal, assertActive }) {
  const userId = String(task.userId), taskId = String(task._id), projectId = task.projectId ? String(task.projectId) : null, conversationId = String(task.conversationId), { image: imgCfg, audio } = task.mediaSettings;
  let imageOptions = null, imageCap = { available: false, reason: "管理员尚未启用图片生成" };
  if (imgCfg) try { if (!imgCfg.model) throw new Error("请管理员在后台选择图片模型"); imageOptions = validateImageOptions(imgCfg); imageCap = await checkCap(imageOptions, ["model", "size"], () => resolveImageServiceConfig(imageOptions.model)); } catch (e) { imageCap = { available: false, reason: e.message }; }
  const capabilities = { image: imageCap, audio: audio?.provider === "deepseek" ? await checkCap(audio, ["voiceId"], getModelConnection) : { available: false, reason: "管理员尚未启用配音服务" } }, mediaQuery = () => createScopedFileQuery({ userId, projectId, conversationId });
  registry.add(defineTaskTool("media_capabilities", "查看当前任务已经配置的图片和配音能力。缺失配置时不得猜测参数或声称已经制作。", {}, async () => capabilities));
  registry.add(defineTaskTool("list_media", "列出当前对话及所属项目任务已经生成的图片、音频与视频素材，使用返回的文件编号继续编辑。", {}, async () => ({
    files: (await StoredFile.find({ ...(await mediaQuery()), category: { $in: ["image", "audio", "video"] } }).select("fileId originalName category mimeType extension videoDuration").sort({ createdAt: -1 }).lean()).map((f) => ({ fileId: f.fileId, name: f.originalName, category: f.category, mimeType: f.mimeType, extension: f.extension, videoDuration: f.videoDuration })),
  })));
  async function run({ kind, feature, service, body, name, callId }) {
    await assertActive();
    const clientOperationId = opUuid(taskId, callId), operationId = `media:${feature}:${userId}:${clientOperationId}`;
    if ((await WorkbenchTask.updateOne({ _id: task._id, stopRequested: false, status: "running", mediaTasks: { $not: { $elemMatch: { callId } } } }, { $push: { mediaTasks: { callId, operationId, kind, status: "submitting", name, artifactClaimed: false, createdAt: new Date() } } })).modifiedCount !== 1) throw new Error("媒体操作已经提交或任务已停止，禁止重复提交");
    await appendTaskEvent(task, "media_submit", "开始制作媒体", { operationId, kind });
    try {
      await assertActive();
      const res = await service({ userId, body, clientOperationId, signal });
      if (!res.data.success) throw new Error(res.data.message || res.data.error || "媒体制作失败");
      if (kind === "image") {
        const artifacts = [], failures = res.data.results.flatMap((i, idx) => (i.success ? [] : [{ index: idx, message: i.message }]));
        for (const [i, item] of res.data.results.entries()) if (item.success) artifacts.push(await saveMediaArtifact({ task, fileId: item.fileId, name: res.data.results.length > 1 ? `${name}-${i + 1}` : name, operationId, signal, assertActive, imageIndex: i }));
        await WorkbenchTask.updateOne({ _id: task._id, "mediaTasks.operationId": operationId }, { $set: { "mediaTasks.$.status": "completed", "mediaTasks.$.sourceFileIds": res.data.results.filter((i) => i.success).map((i) => i.fileId), "mediaTasks.$.artifactClaimed": true, "mediaTasks.$.failures": failures } });
        return { completed: true, artifacts, failures, operationId };
      }
      const fileId = res.data.generation.audioFileId, artifact = await saveMediaArtifact({ task, fileId, name, operationId, signal, assertActive });
      await WorkbenchTask.updateOne({ _id: task._id, "mediaTasks.operationId": operationId }, { $set: { "mediaTasks.$.status": "completed", "mediaTasks.$.sourceFileId": fileId } });
      return { completed: true, artifact, operationId };
    } catch (e) { await WorkbenchTask.updateOne({ _id: task._id, "mediaTasks.operationId": operationId }, { $set: { "mediaTasks.$.error": e.message, "mediaTasks.$.status": "failed" } }); throw e; }
  }
  if (capabilities.image.available) {
    const ic = getImageModelConfig(imageOptions.model);
    registry.add(defineTaskTool("generate_image", "按任务已经选择的模型、尺寸和画质生成图片并保存真实文件。", { prompt: textParameter("图片描述"), name: textParameter("图片名称") }, ({ prompt, name }, { callId }) => run({ kind: "image", feature: getImageFeature(imageOptions.model), service: generateImage, body: { ...imageOptions, prompt }, name, callId })));
    registry.add(defineTaskTool("edit_image", "编辑已经存在的参考图片并保存结果，必须使用真实素材编号。", { prompt: textParameter("修改要求"), imageFileIdsJson: textParameter(`1到${ic.maxReferenceImages}个图片文件编号的JSON数组`), name: textParameter("图片名称") }, async ({ prompt, imageFileIdsJson, name }, { callId }) => {
      const ids = JSON.parse(imageFileIdsJson);
      if (!Array.isArray(ids) || ids.length > ic.maxReferenceImages || ids.some((id) => typeof id !== "string") || new Set(ids).size !== ids.length) throw new Error("素材编号列表无效");
      const query = await mediaQuery(), files = [];
      for (const fileId of ids) { const f = await StoredFile.findOne({ ...query, fileId, category: "image" }); if (!f) throw new Error("当前对话无法使用该素材或类型不符"); files.push(f); }
      validateImageReferences(imageOptions.model, files.map((f) => ({ name: f.originalName, type: f.mimeType, size: f.size })), { requireImages: true });
      const images = await Promise.all(files.map(async (f) => new File([await readStoredFileBuffer(f)], f.originalName, { type: f.mimeType })));
      return run({ kind: "image", feature: getImageFeature(imageOptions.model, true), service: editImage, body: { ...imageOptions, prompt, images }, name, callId });
    }));
  }
  if (capabilities.audio.available) registry.add(defineTaskTool("generate_speech", "使用用户为本任务指定的声音及音频参数朗读文本，保存真实音频。", { text: textParameter("完整朗读稿"), name: textParameter("音频名称") }, ({ text, name }, { callId }) => { const { provider: _p, ...params } = audio; return run({ kind: "audio", feature: "deepseek_tts", service: generateDeepSeekSpeech, body: { ...params, text }, name, callId }); }));
}
