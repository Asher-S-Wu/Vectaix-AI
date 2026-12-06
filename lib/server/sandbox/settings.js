import dbConnect from "@/lib/db";
import PlatformSettings from "@/models/PlatformSettings";
import { applyEncryptedApiKey, decryptSecret, httpError, publicSecretConfig } from "@/lib/server/security/secrets.mjs";
import { DEFAULT_SANDBOX_SETTINGS } from "./config.js";

const SECRET_CONTEXT = "platform:sandbox", readConfig = async () => (await dbConnect(), (await PlatformSettings.findById("platform").select("sandboxConfig").lean())?.sandboxConfig || null);
export const sandboxError = httpError;
function validateSandboxSettings(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw httpError("沙盒设置格式无效");
  if (typeof input.enabled !== "boolean") throw httpError("请选择沙盒启用状态");
  const environmentId = String(input.environmentId || "").trim(), timeoutSeconds = Number(input.timeoutSeconds), cpu = Number(input.cpu), memoryGB = Number(input.memoryGB);
  if ((input.enabled || environmentId) && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(environmentId)) throw httpError("请填写有效的 Railway 环境 ID");
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 10 || timeoutSeconds > 300) throw httpError("单次执行时限需为 10 至 300 秒");
  if (!Number.isFinite(cpu) || cpu < 0.5 || cpu > 4) throw httpError("CPU 请设置为 0.5 至 4 vCPU");
  if (!Number.isFinite(memoryGB) || memoryGB < 0.5 || memoryGB > 8) throw httpError("内存请设置为 0.5 至 8 GB");
  if (typeof input.setupCommand !== "string" || input.setupCommand.length > 8000) throw httpError("初始化命令最多 8000 字符");
  return { enabled: input.enabled, environmentId, timeoutSeconds, cpu, memoryGB, setupCommand: input.setupCommand.trim() };
}
export const getAdminSandboxSettings = async () => ({ config: publicSecretConfig(await readConfig(), DEFAULT_SANDBOX_SETTINGS) });
export async function saveAdminSandboxSettings(input, userId) {
  const config = validateSandboxSettings(input), previous = await readConfig();
  applyEncryptedApiKey({ target: config, input, previous, context: SECRET_CONTEXT });
  if (config.enabled && !config.encryptedApiKey) throw httpError("启用沙盒前请填写 Railway API Token");
  await PlatformSettings.updateOne({ _id: "platform" }, { $set: { sandboxConfig: config, updatedBy: userId } }, { upsert: true });
  return { config: publicSecretConfig(config, DEFAULT_SANDBOX_SETTINGS) };
}
export async function getSandboxConnection() {
  const c = await readConfig();
  if (!c?.enabled || !c.encryptedApiKey) return null;
  const { encryptedApiKey, enabled: _e, ...rest } = c;
  return { ...rest, apiKey: decryptSecret(encryptedApiKey, SECRET_CONTEXT) };
}
