"use client";
import { createContext, useContext, useEffect, useState } from "react";
import { AudioLines, FolderOpen, ImagePlus, LayoutGrid, Settings2, SlidersHorizontal } from "lucide-react";
import Link from "@/app/components/layout/NavigationMotion";
import WorkspaceSwitch from "@/app/components/layout/WorkspaceSwitch";
import { getMediaWorkspaces } from "@/lib/media/shared/workspaces";
import { usePathname } from "next/navigation";
import BrandMark from "@/app/components/common/BrandMark";
import VectaixMascot from "@/app/components/common/VectaixMascot";
import HelpLink from "@/app/components/common/HelpLink";
import { useI18n } from "@/lib/client/i18n";
import { apiJson } from "@/lib/client/apiClient";

const MediaAccess = createContext(null);
export const useMediaAccess = () => useContext(MediaAccess);

export const MediaWorkspaceHeading = ({ title, description, modelLabel }) => (
  <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
    <div className="min-w-0"><h1 className="text-[28px] font-semibold leading-tight tracking-[-0.02em]">{title}</h1><p className="mt-2 max-w-prose text-sm leading-6 text-zinc-500">{description}</p></div>
    {modelLabel && <span className="w-fit shrink-0 rounded-full border border-zinc-200 px-3 py-1 text-xs text-zinc-600 dark:border-zinc-700">{modelLabel}</span>}
  </header>
);

export function MediaServiceNotice({ enabled }) {
  const { t } = useI18n();
  const { user } = useMediaAccess();
  const returnTo = encodeURIComponent(usePathname());
  if (enabled) return null;
  return (
    <div role="status" className="rounded-xl border border-amber-300 px-4 py-3 text-sm leading-6 text-amber-800 dark:border-amber-900 dark:text-amber-200">
      {t("这项服务尚未开通。已有作品可以查看和删除，创作功能在管理员配置服务后开放。", "This service has not been enabled. You can view and delete existing work. Creation becomes available after an administrator configures the service.")}
      {user.isAdmin && <Link href={`/settings?section=admin&adminSection=media&returnTo=${returnTo}`} className="ml-2 font-medium underline">{t("前往媒体设置", "Open media settings")}</Link>}
    </div>
  );
}

export function ApplyGlobalMediaButton({ section, audioProvider, value, disabled = false, onBusyChange }) {
  const { t, localizeMessage } = useI18n();
  const [busy, setBusy] = useState(false), [saved, setSaved] = useState(""), [error, setError] = useState("");
  const selection = JSON.stringify({ section, value });
  const save = async () => {
    setBusy(true); onBusyChange?.(true); setSaved(""); setError("");
    try { await apiJson("/api/admin/media", { method: "PUT", body: { [section]: value, ...(audioProvider ? { audioProvider } : {}) } }); setSaved(selection); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); onBusyChange?.(false); }
  };
  return (
    <div className="space-y-2">
      <button type="button" disabled={disabled || busy} onClick={save} className="inline-flex min-h-10 items-center justify-center rounded-xl border border-zinc-200 bg-white px-4 py-2 text-sm font-medium text-zinc-700 transition-colors hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700">{busy ? t("正在保存…", "Saving…") : t("设为全平台默认参数", "Set as default for all users")}</button>
      {audioProvider && <p className="text-xs text-zinc-500">{t("保存后，聊天朗读和 Vectaix AI 配音将使用这个音色和参数。", "Chat read-aloud and Vectaix AI’s speech will then use this voice and these settings.")}</p>}
      {saved === selection && <p role="status" className="text-xs text-primary">{t("已保存为全平台媒体默认参数", "Saved as the media defaults for all users")}</p>}
      {error && <p role="alert" className="text-xs text-red-500">{localizeMessage(error)}</p>}
    </div>
  );
}

const navLinkCls = (active) => `flex min-h-10 min-w-0 items-center gap-2.5 whitespace-nowrap rounded-[10px] px-3 py-2 text-sm transition-[background-color,color,box-shadow] duration-150 [&_svg]:shrink-0 ${active ? "nav-pill font-medium text-[var(--text-primary)]" : "hover-wash text-[var(--text-secondary)] hover:text-[var(--text-primary)]"}`;

export default function MediaShell({ user, children }) {
  const { t, locale, setLocale, localizeMessage } = useI18n();
  const pathname = usePathname(), returnTo = encodeURIComponent(pathname);
  const mascotVariant = pathname === "/media/image" ? "image" : pathname === "/media/audio" ? "audio" : "studio";
  const [capabilities, setCapabilities] = useState(null), [error, setError] = useState(null), [loading, setLoading] = useState(true), [reloadTick, setReloadTick] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    apiJson("/api/media/capabilities", { signal: c.signal })
      .then((res) => { if (!c.signal.aborted) { setCapabilities(res); setError(null); } })
      .catch((err) => { if (!c.signal.aborted) setError(err); })
      .finally(() => { if (!c.signal.aborted) setLoading(false); });
    return () => c.abort();
  }, [reloadTick]);
  const navItems = [{ href: "/media", label: t("创作首页", "Overview"), icon: LayoutGrid }, ...getMediaWorkspaces(locale).map((item) => ({ ...item, icon: item.kind === "image" ? ImagePlus : AudioLines }))];
  return (
    <MediaAccess.Provider value={{ user, capabilities }}>
      <div className="app-shell flex h-dvh flex-col overflow-hidden md:flex-row">
        <aside className="agent-sidebar workspace-sidebar flex w-full shrink-0 flex-row items-center gap-2.5 px-3 py-2 md:w-64 md:flex-col md:items-stretch md:gap-0 md:px-3 md:pb-3 md:pt-4">
          <div className="brand-lockup md:px-1 md:pb-3"><BrandMark size={26} /><span className="hidden md:inline">Vectaix AI</span></div>
          <div className="max-md:basis-[200px] max-md:shrink"><WorkspaceSwitch active="media" /></div>
          <nav aria-label={t("媒体创作", "Media studio")} className="mt-3.5 hidden flex-col gap-0.5 md:flex">
            {navItems.map(({ href, label, icon: Icon }) => <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined} className={navLinkCls(pathname === href)}><Icon size={17} />{label}</Link>)}
            <span aria-hidden="true" className="mx-3 my-2 h-px bg-[var(--border-color)]" />
            <Link href={`/settings?section=files&returnTo=${returnTo}`} className={navLinkCls(false)}><FolderOpen size={17} />{t("我的文件", "My files")}</Link>
          </nav>
          <div className="mt-auto hidden min-w-0 pt-5 md:block">
            {user.isAdmin && <Link href={`/settings?section=admin&adminSection=media&returnTo=${returnTo}`} className={navLinkCls(false)}><SlidersHorizontal size={17} />{t("媒体设置", "Media settings")}</Link>}
            <Link href={`/settings?returnTo=${returnTo}`} className={navLinkCls(false)}><Settings2 size={17} /><span className="min-w-0"><span className="block">{t("设置", "Settings")}</span><span className="mt-1 block truncate text-xs text-zinc-500">{user.email}</span></span></Link>
          </div>
          <div className="ml-auto flex md:hidden">
            <Link href={`/settings?section=files&returnTo=${returnTo}`} aria-label={t("我的文件", "My files")} className="hover-wash flex h-10 w-10 items-center justify-center rounded-lg text-zinc-500"><FolderOpen size={18} /></Link>
            <Link href={`/settings?returnTo=${returnTo}`} aria-label={t("设置", "Settings")} className="hover-wash flex h-10 w-10 items-center justify-center rounded-lg text-zinc-500"><Settings2 size={18} /></Link>
          </div>
        </aside>
        <div className="app-panel flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <header className="flex min-h-[52px] shrink-0 items-center justify-end gap-3 px-3 py-1 md:min-h-14 md:px-5 md:py-1.5">
            <VectaixMascot variant={mascotVariant} size={36} />
            <div className="ml-auto flex items-center gap-1">
              <HelpLink href={`/help?returnTo=${returnTo}`} />
              <button type="button" onClick={() => setLocale(locale === "zh" ? "en" : "zh")} className="icon-button min-h-10 px-2 text-xs font-medium" aria-label={t("切换为 English", "Switch to 中文")}>{locale === "zh" ? "English" : "中文"}</button>
            </div>
          </header>
          <main className="min-h-0 min-w-0 flex-1 overflow-y-auto px-4 pb-11 pt-5 md:px-[clamp(20px,4vw,56px)] md:pb-16 md:pt-7">
            <div className="mx-auto w-full max-w-[1240px]">
              <header className="mb-5 md:hidden">
                <nav aria-label={t("媒体工作区", "Media workspace")} className="flex gap-1 overflow-x-auto">
                  {navItems.map((item) => <Link key={item.href} href={item.href} aria-current={pathname === item.href ? "page" : undefined} className={`whitespace-nowrap rounded-lg px-4 py-2.5 text-sm transition-[background-color,color,box-shadow] duration-150 ${pathname === item.href ? "nav-pill font-medium text-zinc-900" : "hover-wash text-zinc-500 hover:text-zinc-800"}`}>{item.label}</Link>)}
                </nav>
              </header>
              {loading ? <p role="status" className="py-12 text-sm text-zinc-500">{t("正在读取创作服务…", "Loading creative services…")}</p>
                : error ? <div role="alert" className="space-y-4 py-12"><p className="text-sm text-red-600">{localizeMessage(error.message)}</p>{error.status === 401 ? <Link href="/" className="admin-button">{t("重新登录", "Sign in again")}</Link> : <button type="button" className="admin-button" onClick={() => { setLoading(true); setError(null); setReloadTick((v) => v + 1); }}>{t("重新加载", "Reload")}</button>}</div>
                : children}
            </div>
          </main>
        </div>
      </div>
    </MediaAccess.Provider>
  );
}
