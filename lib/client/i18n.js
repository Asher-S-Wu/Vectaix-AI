"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { LOCALE_COOKIE, LOCALES, localeTag, translate } from "@/lib/shared/i18n.mjs";
import { localizeMessage as localizeSystemMessage } from "@/lib/shared/systemMessages.mjs";

const I18nContext = createContext(null);

export function I18nProvider({ initialLocale, children }) {
  const [locale, updateLocale] = useState(initialLocale);
  const router = useRouter();
  const setLocale = useCallback((next) => {
    if (!LOCALES.includes(next)) throw new TypeError("Unsupported interface language.");
    document.cookie = `${LOCALE_COOKIE}=${next}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
    document.documentElement.lang = localeTag(next); updateLocale(next); localStorage.setItem(LOCALE_COOKIE, next); router.refresh();
  }, [router]);
  useEffect(() => {
    const sync = (e) => { if (e.key === LOCALE_COOKIE && LOCALES.includes(e.newValue)) { document.documentElement.lang = localeTag(e.newValue); updateLocale(e.newValue); router.refresh(); } };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [router]);
  const value = useMemo(() => ({
    locale, setLocale,
    t: (zh, en, values) => translate(locale, zh, en, values),
    formatDate: (date, opts) => new Intl.DateTimeFormat(localeTag(locale), opts).format(new Date(date)),
    formatNumber: (num, opts) => new Intl.NumberFormat(localeTag(locale), opts).format(num),
    formatSize: (s) => { const fmt = (v, o) => new Intl.NumberFormat(localeTag(locale), o).format(v); return s < 1024 ? `${fmt(s)} B` : s < 1048576 ? `${fmt(s / 1024, { maximumFractionDigits: 1 })} KB` : `${fmt(s / 1048576, { maximumFractionDigits: 1 })} MB`; },
    localizeMessage: (msg) => localizeSystemMessage(msg, locale),
  }), [locale, setLocale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useI18n must be used within I18nProvider.");
  return ctx;
}
