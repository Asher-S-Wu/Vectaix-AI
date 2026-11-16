"use client";

import { Menu, SquarePen, FolderOpen } from "lucide-react";
import MonthlyUsage from "./MonthlyUsage";
import { useI18n } from "@/lib/client/i18n";
import VectaixMascot from "../common/VectaixMascot";
import HelpLink from "../common/HelpLink";

export default function ChatHeader({ title, showMascot, busy, onToggleSidebar, onStartNewChat, sidebarOpen, onOpenResources, projectName, userId, tasks, onOpenUsage }) {
  const { t, locale, setLocale } = useI18n();
  return (
    <header className={`z-40 flex min-h-14 items-center gap-1 border-b px-2 py-1.5 transition-colors max-[420px]:flex-wrap sm:px-4 ${showMascot ? "border-zinc-100" : "border-transparent"}`}>
      <button
        onClick={onToggleSidebar}
        type="button"
        aria-label={sidebarOpen ? t("收起对话列表", "Close chat list") : t("打开对话列表", "Open chat list")}
        aria-expanded={sidebarOpen}
        className="shrink-0 rounded-lg p-2 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-primary md:hidden"
      >
        <Menu size={20} />
      </button>
      {showMascot && <VectaixMascot variant="chat" busy={busy} size={30} />}
      {showMascot ? <h1 className="min-w-0 flex-1 truncate px-1 text-sm font-medium text-zinc-800 sm:px-0">
        {title || t("新任务", "New task")}
      </h1> : <span className="flex-1" />}
      <div className="flex shrink-0 items-center max-[420px]:w-full max-[420px]:justify-end sm:gap-1">
        {userId && <HelpLink />}
        <button type="button" onClick={() => setLocale(locale === "zh" ? "en" : "zh")} lang={locale === "zh" ? "en" : "zh"} aria-label={t("切换为 English", "Switch to 中文")} className="rounded-lg px-2 py-2 text-xs font-medium text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-primary">
          {locale === "zh" ? "English" : "中文"}
        </button>
        <button type="button" onClick={onOpenResources} className="flex items-center gap-1.5 rounded-lg p-2 text-sm text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-primary" aria-label={projectName ? t("{project}：资料与成果", "{project}: files and results", { project: projectName }) : t("资料与成果", "Files and results")}>
          <FolderOpen size={18} /><span className="hidden max-w-28 truncate sm:inline">{projectName || t("资料", "Files")}</span>
        </button>
        <button
          onClick={onStartNewChat}
          type="button"
          aria-label={t("新任务", "New task")}
          className="rounded-lg p-2 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-primary md:hidden"
        >
          <SquarePen size={19} />
        </button>
        {userId && <MonthlyUsage key={userId} tasks={tasks} onOpenUsage={onOpenUsage} />}
      </div>
    </header>
  );
}
