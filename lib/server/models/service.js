import dbConnect from '@/lib/db';
import { createHash } from 'node:crypto';
import PlatformSettings from '@/models/PlatformSettings';
import { encryptSecret, decryptSecret } from '@/lib/server/security/secrets.mjs';
import { DEFAULT_RATES } from '@/lib/server/credits/constants';
import { DEFAULT_MODEL_SETTINGS } from './config';

const SECRET_CONTEXT = 'platform:model';
export function modelError(message, status = 400) { return Object.assign(new Error(message), { status, publicMessage: true }); }

export function validateModelSettings(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw modelError('DeepSeek 设置格式无效');
  for (const field of ['baseUrl', 'protocol', 'modelId']) if (input[field] !== undefined && input[field] !== DEFAULT_MODEL_SETTINGS[field]) throw modelError('AI 对话统一使用 DeepSeek 官方全家桶服务');
  const displayName = String(input.displayName || 'Vectaix AI').trim().slice(0, 100);
  const maxOutputTokens = Number(input.maxOutputTokens);
  if (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 256 || maxOutputTokens > 393216) throw modelError('单次输出长度需为 256 至 393216 的整数');
  if (!['none', 'low', 'high', 'max'].includes(input.reasoningEffort)) throw modelError('请选择有效的思考强度');
  if (!['stella', 'tide'].includes(input.voiceId)) throw modelError('请选择海星或暗潮音色');
  return { ...structuredClone(DEFAULT_MODEL_SETTINGS), displayName, maxOutputTokens, reasoningEffort: input.reasoningEffort, voiceId: input.voiceId };
}

async function readConfig() {
  await dbConnect();
  const record = await PlatformSettings.findById('platform').lean();
  return record?.modelConfig || null;
}

export function publicAdminConfig(config) {
  if (!config) return { ...structuredClone(DEFAULT_MODEL_SETTINGS), hasApiKey: false };
  const { encryptedApiKey, ...visible } = config;
  return { ...visible, hasApiKey: Boolean(encryptedApiKey) };
}

export async function getAdminModelSettings() { return { config: publicAdminConfig(await readConfig()) }; }

export async function saveAdminModelSettings(input, userId) {
  const config = validateModelSettings(input);
  const previous = await readConfig();
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  if (apiKey.length > 8192 || /[\r\n]/.test(apiKey)) throw modelError('API Key 格式无效');
  if (apiKey) config.encryptedApiKey = encryptSecret(apiKey, SECRET_CONTEXT);
  else if (!input.clearApiKey && previous?.encryptedApiKey) {
    if (previous.baseUrl !== config.baseUrl) throw modelError('请重新输入 DeepSeek API Key');
    config.encryptedApiKey = previous.encryptedApiKey;
  }
  await PlatformSettings.updateOne({ _id: 'platform' }, { $set: { modelConfig: config, updatedBy: userId } }, { upsert: true });
  return { config: publicAdminConfig(config) };
}

function asModel(config) {
  return {
    id: 'deepseek-flash', name: config.displayName, upstreamModel: 'deepseek-flash',
    providerId: `deepseek-${createHash('sha256').update(config.encryptedApiKey.data).digest('hex').slice(0, 20)}`, provider: 'deepseek', group: 'deepseek', protocol: 'responses',
    enabled: true, isDefault: true, sortOrder: 0, contextWindow: 1048576,
    maxOutputTokens: config.maxOutputTokens, defaultOutputTokens: config.maxOutputTokens,
    nativeInputs: ['text', 'image', 'document'], supportsTools: true, supportsWebSearch: true,
    billingMode: 'tokens', pricing: { ...DEFAULT_RATES.chat['deepseek-flash'] },
    requestOptions: { reasoning: { effort: config.reasoningEffort } },
  };
}

function requireConfigured(config) {
  if (!config?.encryptedApiKey || config.baseUrl !== DEFAULT_MODEL_SETTINGS.baseUrl) throw modelError('请管理员配置 DeepSeek API Key', 503);
}

export async function getPublicModels() {
  const config = await readConfig();
  if (!config?.encryptedApiKey || config.baseUrl !== DEFAULT_MODEL_SETTINGS.baseUrl) return { models: [], defaultModelId: null };
  const { requestOptions: _options, upstreamModel: _upstream, ...model } = asModel(config);
  return { models: [model], defaultModelId: model.id };
}

export async function getManagedModel(id) {
  const config = await readConfig();
  requireConfigured(config);
  if (id && id !== 'deepseek-flash') throw modelError('此模型已停用，请使用 DeepSeek 对话服务');
  return asModel(config);
}

export async function getModelConnection() {
  const config = await readConfig();
  requireConfigured(config);
  const model = asModel(config);
  return { model, voiceId: config.voiceId, provider: { id: model.providerId, baseUrl: DEFAULT_MODEL_SETTINGS.baseUrl, protocol: 'responses', apiKey: decryptSecret(config.encryptedApiKey, SECRET_CONTEXT) } };
}

export async function getManagedChatRates() {
  const config = await readConfig();
  return config?.encryptedApiKey ? { 'deepseek-flash': { ...DEFAULT_RATES.chat['deepseek-flash'] } } : {};
}
