"use client";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, BookOpen, ChevronDown, ChevronRight, Search, X } from "lucide-react";
import Link from "../layout/NavigationMotion";
import VectaixMascot from "../common/VectaixMascot";
import { useI18n } from "@/lib/client/i18n";

export default function HelpCenter({ sections, initialSection, isAdmin, returnTo }) {
  const { t, locale, setLocale } = useI18n();
  const selectedId = useSearchParams().get("section") ?? initialSection, current = sections.find((s) => s.id === selectedId);
  const [query, setQuery] = useState(""), [directoryOpen, setDirectoryOpen] = useState(false);
  const contentRef = useRef(null), headingRef = useRef(null), focusOnChange = useRef(false), searchInput = useRef(null);

  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean), searching = terms.length > 0;
  const results = searching ? sections.flatMap((section) => section.articles.filter((a) => {
    const text = [section.title, a.title, ...a.paragraphs, ...(a.steps ?? []), ...(a.note ? [a.note] : [])].map((x) => t(...x)).join(" ").toLowerCase();
    return terms.every((term) => text.includes(term));
  }).map((article) => ({ section, article }))) : [];

  const groups = [...(isAdmin ? [{ label: t("管理指南", "Admin guide"), items: sections.filter((s) => s.id.startsWith("admin-")) }] : []), { label: t("使用指南", "User guide"), items: sections.filter((s) => !s.id.startsWith("admin-")) }];
  const sectionHref = (id, articleId) => { const s = new URLSearchParams({ section: id }); if (returnTo !== "/") s.set("returnTo", returnTo); return `/help?${s}${articleId ? `#${articleId}` : ""}`; };
  const selectSection = (e, id, articleId = null) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    window.history.pushState(null, "", sectionHref(id, articleId));
    focusOnChange.current = true; setQuery(""); setDirectoryOpen(false);
    if (id === selectedId && !searching) {
      const target = articleId ? document.getElementById(articleId) : headingRef.current;
      target?.scrollIntoView({ block: "start" }); target?.focus({ preventScroll: true }); focusOnChange.current = false;
    }
  };
  useEffect(() => {
    if (searching) return;
    const articleId = window.location.hash.slice(1), target = articleId ? document.getElementById(articleId) : headingRef.current;
    if (articleId) target?.scrollIntoView({ block: "start" }); else contentRef.current.scrollTop = 0;
    if (focusOnChange.current && target) { target.focus({ preventScroll: true }); focusOnChange.current = false; }
  }, [selectedId, searching]);

  const backLabel = returnTo.startsWith("/media") ? t("返回媒体创作", "Back to Media studio") : t("返回对话", "Back to chat");
  return (
    <div className="app-shell flex h-dvh flex-col overflow-hidden text-[var(--text-primary)]">
      <header className="flex min-h-14 shrink-0 items-center gap-3 px-3 py-1.5 md:gap-7 md:px-5">
        <Link href={returnTo} className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] max-md:w-8 max-md:justify-center" aria-label={backLabel}><ArrowLeft size={18} /><span className="hidden md:inline">{backLabel}</span></Link>
        <div className="flex items-center gap-2"><BookOpen size={19} className="text-[var(--text-muted)]" aria-hidden="true" /><h1 className="text-base font-semibold">{t("帮助文档", "Help docs")}</h1></div>
        <button type="button" className="hover-wash ml-auto min-h-11 rounded-lg px-3 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]" onClick={() => setLocale(locale === "zh" ? "en" : "zh")} lang={locale === "zh" ? "en" : "zh"} aria-label={t("切换为 English", "Switch to 中文")}>{locale === "zh" ? "English" : "中文"}</button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <aside className="flex shrink-0 flex-col px-4 pt-1 max-md:max-h-[60%] md:w-64 md:px-3 md:pt-2">
          <div className="flex min-h-11 shrink-0 items-center gap-2 rounded-[10px] border border-[var(--border-color)] bg-app px-3 text-[var(--text-muted)] focus-within:border-primary" role="search">
            <Search size={17} className="shrink-0" aria-hidden="true" />
            <input ref={searchInput} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("搜索帮助文档", "Search help docs")} aria-label={t("搜索帮助文档", "Search help docs")} className="w-full min-w-0 bg-transparent py-2.5 text-base text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] md:text-[13px]" />
            {query && <button type="button" aria-label={t("清空搜索", "Clear search")} onClick={() => { setQuery(""); searchInput.current.focus(); }} className="flex h-8 w-7 shrink-0 items-center justify-center rounded-md"><X size={16} /></button>}
          </div>
          <button type="button" className="flex min-h-12 shrink-0 items-center gap-3 py-2 text-[13px] text-[var(--text-secondary)] md:hidden" aria-expanded={directoryOpen} aria-controls="help-directory" onClick={() => setDirectoryOpen((v) => !v)}>
            <span>{t("目录", "Contents")}</span><span className="min-w-0 flex-1 truncate text-left text-[var(--text-primary)]">{t(...current.title)}</span><ChevronDown size={17} className={directoryOpen ? "rotate-180" : ""} />
          </button>
          <nav id="help-directory" aria-label={t("帮助目录", "Help topics")} className={`min-h-0 overflow-y-auto py-3 md:block md:py-6 ${directoryOpen ? "block" : "hidden"}`}>
            {groups.map((group) => (
              <div key={group.label} className="mb-5 last:mb-0">
                <p className="px-3 pb-2 text-xs text-[var(--text-muted)]">{group.label}</p>
                {group.items.map((section) => {
                  const active = !searching && section.id === selectedId;
                  return (
                    <a key={section.id} href={sectionHref(section.id)} onClick={(e) => selectSection(e, section.id)} aria-current={active ? "page" : undefined} className={`my-0.5 flex min-h-10 items-center justify-between gap-2 rounded-[10px] px-3 py-2 text-[13px] ${active ? "nav-pill font-medium text-[var(--text-primary)]" : "hover-wash text-[var(--text-secondary)] hover:text-[var(--text-primary)]"}`}>
                      <span>{t(...section.title)}</span><ChevronRight size={14} className={active ? "opacity-100" : "opacity-0"} aria-hidden="true" />
                    </a>
                  );
                })}
              </div>
            ))}
          </nav>
        </aside>
        <main ref={contentRef} className="app-panel min-h-0 min-w-0 flex-1 overflow-y-auto px-5 pb-16 pt-6 max-md:rounded-t-[18px] max-md:border-t max-md:border-[var(--border-color)] md:px-14 md:py-11">
          <div className="mx-auto w-full max-w-[820px]">
            {searching ? <>
              <header className="flex items-center justify-between gap-4 pb-6">
                <div className="min-w-0">
                  <h2 className="text-[26px] font-semibold leading-tight md:text-[32px]">{t("搜索结果", "Search results")}</h2>
                  <p role="status" className="mt-3 text-sm leading-7 text-[var(--text-secondary)]">{results.length ? t("找到 {count} 篇相关说明", results.length === 1 ? "{count} matching article" : "{count} matching articles", { count: results.length }) : t("没有找到相关说明。试试“图片”“文件”这样的功能名称。", "No articles match. Try a feature name such as “images” or “files”.")}</p>
                </div>
                <VectaixMascot variant="browser" size={52} />
              </header>
              <div>{results.map(({ section, article }) => (
                <a key={article.id} href={sectionHref(section.id, article.id)} onClick={(e) => selectSection(e, section.id, article.id)} className="group relative block border-t border-[var(--border-color)] py-6 pr-8">
                  <span className="text-xs text-[var(--text-muted)]">{t(...section.title)}</span>
                  <h3 className="mt-2 text-lg font-semibold group-hover:text-primary">{t(...article.title)}</h3>
                  <p className="mt-2 line-clamp-2 text-[13px] leading-7 text-[var(--text-secondary)]">{t(...article.paragraphs[0])}</p>
                  <ChevronRight size={18} className="absolute right-0 top-1/2 text-[var(--text-muted)] group-hover:text-primary" aria-hidden="true" />
                </a>
              ))}</div>
            </> : <>
              <header className="flex items-center justify-between gap-4 pb-6">
                <div className="min-w-0">
                  <p className="mb-2 text-[13px] text-[var(--text-muted)]">{current.id.startsWith("admin-") ? t("管理员指南", "Admin guide") : t("使用指南", "User guide")}</p>
                  <h2 ref={headingRef} tabIndex={-1} className="text-[26px] font-semibold leading-tight md:text-[32px]">{t(...current.title)}</h2>
                  <p className="mt-3 max-w-[54ch] text-sm leading-7 text-[var(--text-secondary)]">{t(...current.summary)}</p>
                </div>
                <VectaixMascot variant="help" size={52} />
              </header>
              <nav className="flex flex-wrap gap-x-5 gap-y-1.5 border-y border-[var(--border-color)] py-4 max-md:flex-col" aria-label={t("本节内容", "In this topic")}>{current.articles.map((a) => <a key={a.id} href={`#${a.id}`} className="py-1 text-[13px] text-primary underline underline-offset-4">{t(...a.title)}</a>)}</nav>
              {current.articles.map((article) => (
                <article key={article.id} id={article.id} tabIndex={-1} className="rise-in border-b border-[var(--border-light)] py-8 last:border-b-0">
                  <h3 className="mb-4 text-xl font-semibold">{t(...article.title)}</h3>
                  {article.paragraphs.map((p, i) => <p key={i} className="mt-3 break-words text-sm leading-7 text-[var(--text-secondary)] first:mt-0">{t(...p)}</p>)}
                  {article.steps && <ol className="mt-5 grid list-decimal gap-3 pl-6 text-sm leading-7 text-[var(--text-secondary)]">{article.steps.map((s, i) => <li key={i} className="pl-1 marker:font-semibold marker:text-primary">{t(...s)}</li>)}</ol>}
                  {article.note && <aside className="mt-5 border-l-2 border-primary py-1 pl-4 text-[13px] leading-7 text-[var(--text-secondary)]">{t(...article.note)}</aside>}
                  {article.action && <Link href={article.action.href} className="mt-4 inline-flex min-h-11 items-center gap-1.5 text-[13px] font-medium text-primary hover:underline">{t(...article.action.label)}<ChevronRight size={16} aria-hidden="true" /></Link>}
                </article>
              ))}
            </>}
          </div>
        </main>
      </div>
    </div>
  );
}
