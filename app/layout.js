import "./globals.css";
import "katex/dist/katex.min.css";
import "highlight.js/styles/github-dark.css";
import { Outfit } from "next/font/google";
import { headers } from "next/headers";
import { ToastProvider } from "./components/common/ToastProvider";
import { NavigationMotionProvider } from "./components/layout/NavigationMotion";
import { UI_THEME_MODE_KEY } from "@/lib/shared/storageKeys";
import { I18nProvider } from "@/lib/client/i18n";
import { getLocale } from "@/lib/server/i18n";
import { localeTag, translate } from "@/lib/shared/i18n.mjs";
import { AppearanceProvider } from "@/lib/client/theme";
import { getAuthPayload } from "@/lib/auth";
import UserSettings from "@/models/UserSettings";

const display = Outfit({ subsets: ["latin"], weight: ["500", "600"], variable: "--font-display", display: "swap" });

export async function generateMetadata() {
  const locale = await getLocale();
  return {
    title: translate(locale, "Vectaix AI · AI 工作助手", "Vectaix AI · AI workspace"),
    description: translate(locale, "让 Vectaix AI 帮你查资料、分析文件，再把任务拆开做完。", "Research, analyze files, and complete tasks with Vectaix AI, an AI assistant that works with tools."),
    manifest: "/manifest.webmanifest",
    icons: { shortcut: "/icon", icon: "/icon", apple: "/apple-icon" },
    other: { "mobile-web-app-capable": "yes" },
  };
}

export const viewport = { themeColor: "#ffffff", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default async function RootLayout({ children }) {
  const [nonce, locale, auth] = await Promise.all([headers().then((h) => h.get("x-csp-nonce")), getLocale(), getAuthPayload()]);
  const settings = auth ? await UserSettings.findOne({ userId: auth.userId }).select("appearance.themeMode").lean() : null;
  const accountTheme = auth ? (settings?.appearance?.themeMode || "system") : null;
  const themeScript = `(function(){try{var a=${JSON.stringify(accountTheme)},m=a||localStorage.getItem('${UI_THEME_MODE_KEY}');if(a)localStorage.setItem('${UI_THEME_MODE_KEY}',a);if(m==='dark'||((m==='system'||m===null)&&matchMedia('(prefers-color-scheme: dark)').matches)){var r=document.documentElement;r.classList.add('dark-mode');r.style.colorScheme='dark';r.style.backgroundColor='#111815';}}catch(e){}})();`;
  return (
    <html lang={localeTag(locale)} className={display.variable} suppressHydrationWarning>
      <head><script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body><I18nProvider initialLocale={locale}><AppearanceProvider><ToastProvider><NavigationMotionProvider><div className="main-layout h-full">{children}</div></NavigationMotionProvider></ToastProvider></AppearanceProvider></I18nProvider></body>
    </html>
  );
}
