import { createHash } from "node:crypto";
import dbConnect from "@/lib/db";
import PlatformSettings from "@/models/PlatformSettings";
import { applyEncryptedApiKey, decryptSecret, httpError, publicSecretConfig } from "@/lib/server/security/secrets.mjs";
import { DEFAULT_MODEL_SETTINGS } from "./config.js";

const SECRET_CONTEXT = "platform:model", readConfig = async () => (await dbConnect(), (await PlatformSettings.findById("platform").lean())?.modelConfig || null);
export function validateModelSettings(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw httpError("DeepSeek 设置格式无效");
  if (["baseUrl", "protocol", "modelId"].some((f) => input[f] !== undefined && input[f] !== DEFAULT_MODEL_SETTINGS[f])) throw httpError("AI 对话统一使用 DeepSeek 官方全家桶服务");
  const maxOutputTokens = Number(input.maxOutputTokens);
  if (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 256 || maxOutputTokens > 393216) throw httpError("单次输出长度需为 256 至 393216 的整数");
  if (!["none", "low", "high", "max"].includes(input.reasoningEffort)) throw httpError("请选择有效的思考强度");
  if (!["stella", "tide"].includes(input.voiceId)) throw httpError("请选择海星或暗潮音色");
  return { ...structuredClone(DEFAULT_MODEL_SETTINGS), displayName: String(input.displayName || "Vectaix AI").trim().slice(0, 100), maxOutputTokens, reasoningEffort: input.reasoningEffort, voiceId: input.voiceId };
}
const asModel = (c) => ({
  id: "deepseek-flash", name: c.displayName, upstreamModel: "deepseek-flash",
  providerId: `deepseek-${createHash("sha256").update(c.encryptedApiKey.data).digest("hex").slice(0, 20)}`,
  provider: "deepseek", group: "deepseek", protocol: "responses", enabled: true, isDefault: true, sortOrder: 0,
  contextWindow: 1048576, maxOutputTokens: c.maxOutputTokens, defaultOutputTokens: c.maxOutputTokens,
  nativeInputs: ["text", "image", "document"], supportsTools: true, supportsWebSearch: true,
  requestOptions: { reasoning: { effort: c.reasoningEffort } },
});
const requireConfigured = (c) => { if (!c?.encryptedApiKey || c.baseUrl !== DEFAULT_MODEL_SETTINGS.baseUrl) throw httpError("请管理员配置 DeepSeek API Key", 503); return c; };
export const getAdminModelSettings = async () => ({ config: publicSecretConfig(await readConfig(), DEFAULT_MODEL_SETTINGS) });
export async function saveAdminModelSettings(input, userId) {
  const config = validateModelSettings(input), previous = await readConfig();
  applyEncryptedApiKey({ target: config, input, previous, context: SECRET_CONTEXT, baseUrlChangedMsg: "请重新输入 DeepSeek API Key" });
  await PlatformSettings.updateOne({ _id: "platform" }, { $set: { modelConfig: config, updatedBy: userId } }, { upsert: true });
  return { config: publicSecretConfig(config, DEFAULT_MODEL_SETTINGS) };
}
export async function getPublicModels() {
  const c = await readConfig();
  if (!c?.encryptedApiKey || c.baseUrl !== DEFAULT_MODEL_SETTINGS.baseUrl) return { models: [], defaultModelId: null };
  const { requestOptions: _o, upstreamModel: _u, ...model } = asModel(c);
  return { models: [model], defaultModelId: model.id };
}
export async function getManagedModel(id) {
  const model = asModel(requireConfigured(await readConfig()));
  if (id && id !== "deepseek-flash") throw httpError("此模型已停用，请使用 DeepSeek 对话服务");
  return model;
}
export async function getModelConnection() {
  const c = requireConfigured(await readConfig()), model = asModel(c);
  return { model, voiceId: c.voiceId, provider: { id: model.providerId, baseUrl: DEFAULT_MODEL_SETTINGS.baseUrl, protocol: "responses", apiKey: decryptSecret(c.encryptedApiKey, SECRET_CONTEXT) } };
}
