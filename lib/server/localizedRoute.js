import { getRequestLocale } from "@/lib/server/i18n";
import { localizeMessage } from "@/lib/shared/systemMessages.mjs";
import { localeTag } from "@/lib/shared/i18n.mjs";
export const localizedRoute = (handler) => async function route(request, context) {
  const res = await handler(request, context);
  if (res.ok || !res.headers.get("content-type")?.includes("application/json")) return res;
  const payload = await res.json(), locale = getRequestLocale(request), headers = new Headers(res.headers);
  if (typeof payload?.error === "string") payload.error = localizeMessage(payload.error, locale);
  if (typeof payload?.message === "string") payload.message = localizeMessage(payload.message, locale);
  headers.delete("content-length"); headers.set("content-language", localeTag(locale)); headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(payload), { status: res.status, statusText: res.statusText, headers });
};
