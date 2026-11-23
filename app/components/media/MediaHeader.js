"use client";

import { useI18n } from "@/lib/client/i18n";
import Link from '@/app/components/layout/NavigationMotion';
import { usePathname } from 'next/navigation';
import { getMediaWorkspaces } from '@/lib/media/shared/workspaces';

// Desktop lists these in the sidebar; phones have no sidebar list, so they get the tabs.
export default function MediaHeader() {
  const { t, locale } = useI18n();
  const pathname = usePathname();
  const items = [{ href: '/media', label: t("创作首页", "Overview") }, ...getMediaWorkspaces(locale)];
  return <header className="mb-5 md:hidden"><nav aria-label={t("媒体工作区", "Media workspace")} className="flex gap-1 overflow-x-auto">{items.map(item => <Link key={item.href} href={item.href} aria-current={pathname === item.href ? 'page' : undefined} className={`whitespace-nowrap rounded-lg px-4 py-2.5 text-sm transition-[background-color,color,box-shadow] duration-150 ${pathname === item.href ? 'nav-pill font-medium text-zinc-900' : 'hover-wash text-zinc-500 hover:text-zinc-800'}`}>{item.label}</Link>)}</nav></header>;
}
