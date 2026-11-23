"use client";

import { Menu, SquarePen, FolderOpen } from "lucide-react";
import { useI18n } from "@/lib/client/i18n";
import VectaixMascot from "../common/VectaixMascot";
import HelpLink from "../common/HelpLink";

export default function ChatHeader({ title, showMascot, busy, onToggleSidebar, onStartNewChat, sidebarOpen, onOpenResources, projectName, userId }) {
  const { t, locale, setLocale } = useI18n();
  return (
    <header className={`z-40 flex min-h-14 items-center gap-1 border-b px-2 py-1.5 transition-colors duration-300 sm:px-4 ${showMascot ? "border-zinc-200" : "border-transparent"}`}>
      <button
        onClick={onToggleSidebar}
        type="button"
        aria-label={sidebarOpen ? t("收起对话列表", "Close chat list") : t("打开对话列表", "Open chat list")}
        aria-expanded={sidebarOpen}
        className="icon-button shrink-0 p-2 md:hidden"
      >
        <Menu size={20} />
      </button>
      {showMascot && <VectaixMascot variant="chat" busy={busy} size={30} className="rise-in" />}
      {showMascot ? <h1 key={title} className="rise-in min-w-0 flex-1 truncate px-1 text-sm font-medium text-zinc-800 sm:px-0">
        {title || t("新任务", "New task")}
      </h1> : <span className="flex-1" />}
      <div className="flex shrink-0 items-center sm:gap-1">
        {userId && <HelpLink />}
        <button type="button" onClick={() => setLocale(locale === "zh" ? "en" : "zh")} lang={locale === "zh" ? "en" : "zh"} aria-label={t("切换为 English", "Switch to 中文")} className="icon-button min-h-10 px-2 text-xs font-medium">
          {locale === "zh" ? "English" : "中文"}
        </button>
        <button type="button" onClick={onOpenResources} className="icon-button min-h-10 gap-1.5 px-2 text-sm" aria-label={projectName ? t("{project}：资料与成果", "{project}: files and results", { project: projectName }) : t("资料与成果", "Files and results")}>
          <FolderOpen size={18} /><span className="hidden max-w-28 truncate sm:inline">{projectName || t("资料", "Files")}</span>
        </button>
        <button
          onClick={onStartNewChat}
          type="button"
          aria-label={t("新任务", "New task")}
          className="icon-button min-h-10 px-2 md:hidden"
        >
          <SquarePen size={19} />
        </button>
      </div>
    </header>
  );
}
