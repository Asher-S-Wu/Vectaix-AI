export const DEFAULT_WEB_SEARCH_SETTINGS = Object.freeze({ enabled: true });

export function normalizeWebSearchSettings(value, { defaultEnabled = DEFAULT_WEB_SEARCH_SETTINGS.enabled } = {}) {
  const isObject = Boolean(value) && typeof value === "object" && !Array.isArray(value);
  return { enabled: isObject && typeof value.enabled === "boolean" ? value.enabled : defaultEnabled };
}
