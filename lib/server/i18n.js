import { cookies, headers } from "next/headers";
import { LOCALE_COOKIE, resolveLocale } from "@/lib/shared/i18n.mjs";
export async function getLocale() { const [jar, h] = await Promise.all([cookies(), headers()]); return resolveLocale(jar.get(LOCALE_COOKIE)?.value, h.get("accept-language") || ""); }
export function getRequestLocale(req) { const c = req.headers.get("cookie")?.split(";").map((i) => i.trim()).find((i) => i.startsWith(`${LOCALE_COOKIE}=`)); return resolveLocale(c?.slice(LOCALE_COOKIE.length + 1), req.headers.get("accept-language") || ""); }
