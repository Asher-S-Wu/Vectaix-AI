import { DEFAULT_WEB_SEARCH_SETTINGS, normalizeWebSearchSettings } from "@/lib/shared/webSearch";
export const parseSystemPrompt = (v) => (typeof v === "string" ? v : "");
export const parseWebSearchEnabled = (v) => parseWebSearchConfig(v).enabled;
export function parseWebSearchConfig(v) {
  if (v == null) return { ...DEFAULT_WEB_SEARCH_SETTINGS, enabled: false };
  if (typeof v !== "object" || Array.isArray(v)) throw new Error("webSearch invalid");
  if (typeof v.enabled !== "boolean") throw new Error("webSearch.enabled invalid");
  return normalizeWebSearchSettings(v, { defaultEnabled: false });
}
