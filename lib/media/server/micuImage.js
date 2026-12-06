import undici from "undici";
import timers from "node:timers/promises";
import { resolveMicuImageConfig } from "@/lib/modelRoutes";
import { getImageModelConfig } from "@/lib/media/shared/models";
import { saveImageBuffer } from "@/lib/media/storage";
import { inspectUploadedFile } from "@/lib/server/storage/fileInspection";

const REQUEST_TIMEOUT_MS = 600_000;
const HARD_ERROR_RE = /invalid[ _-]?(api[ _-]?)?key|authentication|permission|access[ _-]?denied|insufficient|quota|billing|balance|credit.*(?:exhaust|insufficient)|moderation|content[ _-]?(?:policy|filter)|safety|invalid[ _-]?(?:parameter|argument)|unsupported|余额|额度|审核|权限|密钥/i;

class MicuImageAgent extends undici.Agent {
  dispatch(options, handler) {
    return super.dispatch({ ...options, headersTimeout: REQUEST_TIMEOUT_MS, bodyTimeout: REQUEST_TIMEOUT_MS }, handler);
  }
}

const micuImageAgent = new MicuImageAgent({
  headersTimeout: REQUEST_TIMEOUT_MS,
  bodyTimeout: REQUEST_TIMEOUT_MS,
  connectTimeout: REQUEST_TIMEOUT_MS,
});

const createServiceError = (message, status = 502, details = {}) => Object.assign(new Error(message), {
  status, code: "UPSTREAM_ERROR", requestId: undefined, upstreamRejected: false, ...details,
});

const createAbortError = (reason) => createServiceError("图片请求已取消", 499, { name: "AbortError", code: "REQUEST_CANCELLED", cause: reason });
const invalidResponse = (message, requestId) => createServiceError(message, 502, { code: "INVALID_UPSTREAM_RESPONSE", requestId });
const readRequestId = (data, response) => (typeof data?.request_id === "string" && data.request_id.trim()) || response.headers.get("x-request-id")?.trim() || undefined;

function sanitizeErrorDetail(value, apiKey) {
  if (typeof value !== "string") return "";
  return value.replaceAll(apiKey, "[已隐藏]").replace(/\bBearer\s+[^\s;,"')\]]+/gi, "Bearer [已隐藏]")
    .replace(/\bsk-[\w-]+/g, "[已隐藏]").replace(/\s+/g, " ").trim().slice(0, 800);
}

function createResponseError(response, data, apiKey) {
  let code = sanitizeErrorDetail(data?.error?.code ?? data?.code, apiKey) || "UPSTREAM_ERROR";
  const upstreamMessage = sanitizeErrorDetail(typeof data === "string" ? data : data?.error?.message ?? data?.message, apiKey);
  const upstreamType = sanitizeErrorDetail(data?.error?.type, apiKey);
  const upstreamParam = sanitizeErrorDetail(data?.error?.param, apiKey);
  let status = response.status >= 400 ? response.status : 502;
  if (status === 400 && /too many requests|rate[ _-]?limit/i.test(`${code} ${upstreamType} ${upstreamMessage}`)) {
    status = 429;
    code = "UPSTREAM_RATE_LIMITED";
  }
  const lower = code.toLowerCase();
  let message = status === 401 || lower.includes("invalid_api_key") ? "Micu 图片服务的 API 密钥无效"
    : status === 403 || lower.includes("permission") || lower.includes("access_denied") ? "Micu 图片服务尚未开通所选模型权限"
    : status === 429 ? "Micu 图片服务请求过于频繁，请稍后再试"
    : status === 400 || status === 422 ? `Micu 图片服务拒绝了本次请求（${status}）`
    : `Micu 图片服务请求失败（${status}）`;
  if (upstreamMessage) message += `：${upstreamMessage}`;
  return createServiceError(message, status, {
    code,
    requestId: sanitizeErrorDetail(readRequestId(data, response), apiKey) || undefined,
    upstreamStatus: response.status,
    upstreamMessage,
    upstreamType,
    upstreamParam,
    upstreamRejected: response.status >= 400 && response.status < 500,
  });
}

function decodeImage(data, requestId) {
  const encoded = data?.data?.[0]?.b64_json;
  if (typeof encoded !== "string" || !encoded) throw invalidResponse("Micu 图片服务没有返回图片结果", requestId);
  if (encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) {
    throw invalidResponse("Micu 图片服务返回的图片编码无效", requestId);
  }
  const input = Buffer.from(encoded, "base64");
  if (input.toString("base64") !== encoded) throw invalidResponse("Micu 图片服务返回的图片编码无效", requestId);
  for (const extension of ["png", "jpg", "webp"]) {
    const inspected = inspectUploadedFile(input, extension);
    if (inspected) return { input, mimeType: inspected.mimeType };
  }
  throw invalidResponse("Micu 图片服务返回的内容不是有效的 PNG、JPEG 或 WebP 图片", requestId);
}

async function requestMicuImageOnce({ model, prompt, size, images = [], signal, connection }) {
  const quality = getImageModelConfig(model).fixedQuality;
  const { apiKey, endpoint, editEndpoint } = connection;
  if (signal?.aborted) throw createAbortError(signal.reason);

  const controller = new AbortController();
  const cancel = () => controller.abort(createAbortError(signal.reason));
  signal?.addEventListener("abort", cancel, { once: true });
  const timeout = setTimeout(() => controller.abort(createServiceError("Micu 图片服务请求超时，请稍后再试", 504, { code: "UPSTREAM_TIMEOUT" })), REQUEST_TIMEOUT_MS);

  let requestId;
  try {
    const headers = { Authorization: `Bearer ${apiKey}` };
    const fields = { model, prompt, size, quality, n: 1, response_format: "b64_json" };
    let body;
    if (images.length) {
      body = new undici.FormData();
      for (const [key, value] of Object.entries(fields)) body.set(key, value);
      const field = images.length === 1 ? "image" : "image[]";
      for (const image of images) body.append(field, image, image.name);
    } else {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(fields);
    }

    const response = await undici.fetch(images.length ? editEndpoint : endpoint, {
      method: "POST", headers, body, signal: controller.signal, dispatcher: micuImageAgent, redirect: "error",
    });
    requestId = readRequestId(undefined, response);
    if (!response.ok) {
      const text = await response.text();
      let errorData = text;
      try { errorData = JSON.parse(text); } catch { /* plain-text upstream body */ }
      throw createResponseError(response, errorData, apiKey);
    }
    let data;
    try { data = await response.json(); }
    catch (error) {
      if (controller.signal.aborted) throw controller.signal.reason;
      if (!(error instanceof SyntaxError)) throw error;
      throw invalidResponse("Micu 图片服务返回了无法识别的结果", requestId);
    }
    requestId = readRequestId(data, response);
    if (data?.error || data?.code) throw createResponseError(response, data, apiKey);
    return decodeImage(data, requestId);
  } catch (error) {
    if (controller.signal.aborted) {
      controller.signal.reason.requestId = requestId;
      throw controller.signal.reason;
    }
    if (error?.upstreamStatus) {
      console.error("[Micu Image] request failed:", {
        status: error.status, upstreamStatus: error.upstreamStatus, code: error.code,
        type: error.upstreamType, param: error.upstreamParam, message: error.upstreamMessage,
        requestId: error.requestId, model, size, quality, inputImageCount: images.length,
      });
    }
    if (error?.status) throw error;
    throw createServiceError("暂时无法连接 Micu 图片服务", 502, { code: "UPSTREAM_NETWORK_ERROR", requestId, cause: error });
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", cancel);
  }
}

function isHardImageError(error) {
  if (error.name === "AbortError" || error.code === "REQUEST_CANCELLED") return true;
  if (HARD_ERROR_RE.test(`${error.code} ${error.upstreamType || ""} ${error.upstreamMessage || ""}`)) return true;
  return error.status >= 400 && error.status < 500 && ![408, 409, 425, 429].includes(error.status);
}

export async function requestMicuImage(options) {
  const connection = options.connection || await resolveMicuImageConfig();
  getImageModelConfig(options.model);
  const attempts = [];
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await requestMicuImageOnce({ ...options, connection });
    } catch (error) {
      attempts.push({ success: false, requestId: error.requestId, code: error.code, status: error.status, message: error.message, upstreamRejected: error.upstreamRejected === true });
      error.attempts = attempts;
      if (isHardImageError(error) || attempt === 4) throw error;
      try { await timers.setTimeout(1000 * 2 ** attempt, undefined, { signal: options.signal }); }
      catch { throw Object.assign(createAbortError(options.signal?.reason), { attempts }); }
    }
  }
}

export async function generateAndStoreMicuImageFile({ userId, model, prompt, size, images = [], ownerType, ownerId, signal, mediaWriteLease, connection }) {
  const { input, mimeType } = await requestMicuImage({ model, prompt, size, images, signal, connection });
  if (signal?.aborted) throw createAbortError(signal.reason);
  return saveImageBuffer({ userId, input, mimeType, ownerType, ownerId, mediaWriteLease });
}
