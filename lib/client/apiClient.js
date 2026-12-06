import { clientText, getClientLocale } from "@/lib/shared/i18n.mjs";
import { localizeMessage } from "@/lib/shared/systemMessages.mjs";

export async function apiRequest(path, init = {}) {
  let res;
  try { res = await fetch(path, init); }
  catch (err) {
    if (err.name === "AbortError") throw err;
    throw new Error(clientText("网络连接失败，请检查网络后重试。", "Could not connect. Check your network and try again."), { cause: err });
  }
  const isJson = (res.headers.get("content-type") || "").includes("application/json");
  const payload = await (isJson ? res.json() : res.text()).catch(() => null);
  if (!res.ok) {
    const raw = (payload && typeof payload === "object" ? payload.error || payload.message : typeof payload === "string" ? payload : "") || clientText("请求失败（{status}）", "Request failed ({status}).", { status: res.status });
    throw Object.assign(new Error(localizeMessage(String(raw), getClientLocale())), { status: res.status, payload });
  }
  return payload;
}

export const apiJson = (path, { method = "GET", body, headers, ...rest } = {}) => apiRequest(path, { method, headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}), ...rest });
