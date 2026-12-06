"use client";
import { useI18n } from "@/lib/client/i18n";
import { translate } from "@/lib/shared/i18n.mjs";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, FileScan, Lightbulb, Loader2, Paintbrush, Scale, Search, Terminal, Zap } from "lucide-react";
import Markdown from "../common/Markdown";
import { LoadingSweepText, ToolRunPreview, hasToolRunPreview } from "./MessageListHelpers";

const TOOL_LABELS = {
  update_plan: ["更新计划", "Update plan"], save_progress: ["保存进度", "Save progress"], list_documents: ["查看项目资料", "List project files"], read_document: ["阅读资料", "Read document"],
  list_library: ["查看文件库", "Browse file library"], read_file: ["读取文件", "Read file"], edit_file: ["编辑文件", "Edit file"], load_skill: ["读取技能", "Read skill"],
  read_skill_file: ["读取技能资料", "Read skill file"], read_skill_image: ["查看技能图片", "View skill image"], deepseek_web_search: ["搜索资料", "Search the web"], deepseek_read_url: ["阅读网页", "Read web page"],
  deepseek_search: ["搜索资料", "Search the web"], deepseek_fetch: ["阅读网页", "Read web page"], create_report: ["制作报告", "Create report"], create_table: ["制作表格", "Create spreadsheet"],
  inspect_table: ["查看表格", "Inspect spreadsheet"], transform_table: ["整理表格", "Transform spreadsheet"], read_task_step: ["查看任务记录", "Read task history"], media_capabilities: ["查看媒体设置", "Check media settings"],
  list_media: ["查看媒体文件", "List media files"], generate_image: ["生成图片", "Generate image"], edit_image: ["编辑图片", "Edit image"], generate_speech: ["生成语音", "Generate speech"], browser: ["操作浏览器", "Use browser"],
};
const VALID_KINDS = new Set(["thought", "search", "reader", "tool", "planner", "writer", "image_gen"]);
const STEP_ICONS = { search: Search, reader: FileScan, planner: Scale, writer: Zap, tool: Terminal, thought: Lightbulb };

function getToolLabel(tool, locale) {
  if (tool?.startsWith("ext_")) {
    const match = [["_resource", "读取外部资料", "Read connected resources"], ["_prompt", "读取提示模板", "Read prompt template"], ["_files", "访问远端文件", "Access remote files"]].find(([s]) => tool.endsWith(s));
    return translate(locale, ...(match ? [match[1], match[2]] : ["调用外部工具", "Use connected tool"]));
  }
  return TOOL_LABELS[tool] ? translate(locale, ...TOOL_LABELS[tool]) : translate(locale, "执行工具", "Run tool");
}

function normalizeTimeline(timeline) {
  if (!Array.isArray(timeline)) return [];
  return timeline
    .filter((s) => s && typeof s === "object" && VALID_KINDS.has(s.kind))
    .map((s) => ({ id: s.id, kind: s.kind, tool: s.tool, eventType: s.eventType, status: s.status, content: typeof s.content === "string" ? s.content : "", query: typeof s.query === "string" ? s.query : "", title: typeof s.title === "string" ? s.title : "", url: typeof s.url === "string" ? s.url : "", message: typeof s.message === "string" ? s.message : "" }))
    .reduce((acc, step) => {
      const last = acc.at(-1);
      if (last?.kind === "thought" && step.kind === "thought") acc[acc.length - 1] = { ...last, id: step.id || last.id, status: step.status === "streaming" ? "streaming" : last.status, content: [last.content, step.content].filter(Boolean).join("\n\n") };
      else acc.push(step);
      return acc;
    }, []);
}

const StepText = ({ text, active }) => (active ? <LoadingSweepText text={text} className="loading-sweep-step" /> : <span>{text}</span>);

export default function ThinkingBlock({ thought, isStreaming, isSearching, searchError, timeline, tools, bodyText, showThoughtDetails = true }) {
  const { t, locale, formatNumber, localizeMessage } = useI18n();
  const [collapsed, setCollapsed] = useState(false), [expandedId, setExpandedId] = useState(null), [manualId, setManualId] = useState(null), [dismissedId, setDismissedId] = useState(null);
  const containerRef = useRef(null), autoCollapsedRef = useRef(false);
  const safeThought = typeof thought === "string" ? thought : "", safeBody = typeof bodyText === "string" ? bodyText : "";
  const rawItems = normalizeTimeline(timeline), hasTimeline = rawItems.length > 0;
  const items = hasTimeline ? rawItems : safeThought ? [{ id: "__simple__", kind: "thought", status: isStreaming ? "streaming" : "done", content: safeThought, query: "", title: "", url: "", message: "" }] : [];
  const toolsById = new Map((Array.isArray(tools) ? tools : []).filter((tool) => tool?.id).map((tool) => [`timeline_${tool.id}`, tool]));
  useEffect(() => { if (!collapsed && containerRef.current) containerRef.current.scrollTo({ top: containerRef.current.scrollHeight, behavior: "auto" }); }, [thought, timeline, collapsed]);
  useEffect(() => {
    if (autoCollapsedRef.current) return;
    const timer = setTimeout(() => {
      if (hasTimeline) {
        const list = normalizeTimeline(timeline), last = list.at(-1);
        if (last && last.kind !== "thought") { if (!manualId) setExpandedId(null); return; }
        const lastThought = [...list].reverse().find((s) => s.kind === "thought");
        if (lastThought?.id && !manualId && dismissedId !== lastThought.id) setExpandedId(lastThought.id);
      } else if ((isStreaming || safeThought) && dismissedId !== "__simple__") setExpandedId("__simple__");
    }, 0);
    return () => clearTimeout(timer);
  }, [hasTimeline, timeline, isStreaming, safeThought, manualId, dismissedId]);
  useEffect(() => {
    if (safeBody.length > 0 && !autoCollapsedRef.current) {
      autoCollapsedRef.current = true;
      const timer = setTimeout(() => { setManualId(null); setDismissedId(null); setCollapsed(true); setExpandedId(null); }, 0);
      return () => clearTimeout(timer);
    }
    if (!safeBody.length) autoCollapsedRef.current = false;
  }, [safeBody]);
  const isActive = Boolean(isStreaming || isSearching) || items.some((s) => s.status === "running" || s.status === "streaming");
  const toggleStep = (id) => { const next = expandedId === id ? null : id; setDismissedId(next === null ? id : null); setManualId(next); setExpandedId(next); };
  const renderStep = (step, idx) => {
    const isExpanded = expandedId === step.id, isRunning = step.status === "running", isError = step.status === "error";
    const linkedTool = step.id ? toolsById.get(step.id) : null, hasPreview = hasToolRunPreview(linkedTool), Icon = STEP_ICONS[step.kind] || Lightbulb;
    const capsule = `flex w-fit max-w-full items-center gap-[0.55em] rounded-full px-3 py-1.5 text-[0.85em] font-medium leading-[1.35] transition-colors ${isError ? "bg-red-50 text-red-600" : "bg-zinc-100 text-zinc-600 hover:bg-primary/10 hover:text-primary"}`;
    let iconEl = <Icon className="h-[1.05em] w-[1.05em] shrink-0" />, labelEl, canExpand = false, bodyEl = null;
    if (step.kind === "thought" || step.kind === "writer") {
      const streaming = step.kind === "thought" ? step.status === "streaming" : isRunning, hasContent = Boolean(step.content.trim());
      canExpand = (step.kind === "writer" || showThoughtDetails) && hasContent;
      if (step.kind === "thought") {
        iconEl = <div className={`rounded-md p-1 ${streaming ? "animate-pulse bg-primary/10 text-primary motion-reduce:animate-none" : "bg-zinc-200"}`}>{iconEl}</div>;
        labelEl = <StepText text={streaming ? t("思考中", "Thinking") : canExpand ? t("思考过程", "Reasoning") : t("已思考", "Thought complete")} active={streaming && (!hasContent || (isExpanded && manualId !== step.id))} />;
      } else labelEl = <StepText text={localizeMessage(step.message || step.title) || (isRunning ? t("正在整理结果", "Preparing results") : isError ? t("整理结果失败", "Could not prepare results") : t("最终结果已生成", "Results ready"))} active={isRunning} />;
      bodyEl = (
        <div ref={containerRef} className={`thinking-content fade-scrollbar ml-4 mt-2 max-h-[16em] overflow-y-auto rounded-2xl border bg-white/60 p-4 text-sm leading-relaxed ${streaming ? "border-primary/40 ring-1 ring-primary/20" : "border-zinc-200/50"}`}>
          <Markdown enableHighlight={!streaming} enableMath className="thinking-prose text-zinc-500 dark:text-zinc-400">{step.content}</Markdown>
          {streaming && <div className="pointer-events-none sticky bottom-2 mt-2 flex justify-end"><div className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-primary/20 bg-white px-2.5 py-1 text-[11px] text-primary dark:bg-zinc-800"><Loader2 className="h-3 w-3 animate-spin motion-reduce:animate-none" />{t("正在思考…", "Thinking…")}</div></div>}
        </div>
      );
    } else if (step.kind === "search" || step.kind === "reader") {
      const isSearch = step.kind === "search", val = isSearch ? step.query : (() => { try { return new URL(step.url.trim()).hostname.replace(/^www\./i, ""); } catch { return ""; } })(), suffix = val ? t("“{v}”", " “{v}”", { v: val }) : "";
      canExpand = hasPreview;
      labelEl = isRunning
        ? <span className="inline-flex max-w-full items-center"><StepText text={isSearch ? t("联网搜索中", "Searching the web") : t("浏览网页中", "Reading web pages")} active />{suffix && <span className="ml-0.5">{suffix}</span>}</span>
        : <span>{isSearch ? (isError ? t("搜索失败{q}", "Search failed{q}", { q: suffix }) : t("搜索完成{q}", "Search completed{q}", { q: suffix })) : (isError ? t("网页读取失败{h}", "Could not read page{h}", { h: suffix }) : t("网页阅读完成{h}", "Page read{h}", { h: suffix }))}</span>;
      bodyEl = linkedTool && <div className="ml-4 mt-2 w-full max-w-[720px]"><ToolRunPreview tool={linkedTool} /></div>;
    } else if (step.kind === "planner") {
      labelEl = <StepText text={step.title ? localizeMessage(step.title) : isRunning ? t("正在制定计划", "Planning") : isError ? t("制定计划失败", "Planning failed") : t("执行计划已确定", "Plan ready")} active={isRunning} />;
    } else if (step.kind === "image_gen") {
      const m = step.content.match(/(\d+)%/), progress = m ? ` (${formatNumber(Number(m[1]) / 100, { style: "percent" })})` : "";
      iconEl = <div className={`rounded-md p-1 ${isRunning ? "animate-pulse bg-primary/10 text-primary motion-reduce:animate-none" : "bg-zinc-200"}`}><Paintbrush className="h-[1.05em] w-[1.05em] shrink-0" /></div>;
      labelEl = <StepText text={isRunning ? t("生成中{progress}", "Generating{progress}", { progress }) : isError ? t("生成失败", "Generation failed") : t("已生成", "Generated")} active={isRunning} />;
    } else if (step.kind === "tool") {
      canExpand = hasPreview;
      labelEl = <StepText text={step.eventType === "tool_start" && step.tool ? getToolLabel(step.tool, locale) : localizeMessage(step.content || step.message || step.title) || t("工具执行", "Running tool")} active={isRunning} />;
      bodyEl = linkedTool && <div className="ml-4 mt-2 w-full max-w-[720px]"><ToolRunPreview tool={linkedTool} /></div>;
    } else return null;
    const isOpen = canExpand && isExpanded;
    return (
      <div key={step.id || `${step.kind}-${idx}`} className="w-full max-w-full md:max-w-[760px]">
        {canExpand ? <button type="button" onClick={() => toggleStep(step.id)} aria-expanded={isOpen} className={capsule}>{iconEl}{labelEl}<span className="ml-auto">{isOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}</span></button>
          : <div className={`${capsule} ${step.kind === "thought" ? "cursor-default opacity-80" : ""}`}>{iconEl}{labelEl}</div>}
        {isOpen && bodyEl}
      </div>
    );
  };
  return (
    <div className="thinking-block mb-2 w-full max-w-full">
      <button type="button" onClick={() => setCollapsed((v) => !v)} aria-expanded={!collapsed} className="mb-1.5 flex items-center gap-[0.65em] rounded-[0.9em] bg-zinc-100 px-[0.85em] py-[0.55em] text-[1em] font-medium leading-[1.35] text-zinc-600 transition-colors hover:bg-zinc-200 hover:text-zinc-800 dark:bg-[var(--bg-tertiary)] dark:hover:bg-[#33413A] sm:px-[0.95em] sm:py-[0.6em]">
        {isActive ? <Loader2 className="h-[1.15em] w-[1.15em] shrink-0 animate-spin text-primary" /> : <Zap className="h-[1.15em] w-[1.15em] shrink-0" />}
        <span className="flex items-center gap-[0.45em]"><span className="max-w-[240px] truncate">{isActive ? t("正在执行", "Working") : t("执行过程", "Task activity")}</span></span>
        {collapsed ? <ChevronDown className="h-[0.9em] w-[0.9em] shrink-0" /> : <ChevronUp className="h-[0.9em] w-[0.9em] shrink-0" />}
      </button>
      {!hasTimeline && !isSearching && typeof searchError === "string" && searchError && <div className="mt-[0.45em] rounded-[0.7em] border border-red-200 bg-red-50 px-[0.85em] py-[0.6em] text-[0.85em] leading-[1.4] text-red-600">{t("搜索失败：{error}", "Search failed: {error}", { error: localizeMessage(searchError) })}</div>}
      {!collapsed && <div className="ml-[0.35em] flex flex-col gap-[0.45em] border-l-2 border-zinc-200/80 py-[0.25em] pl-[0.8em] dark:border-[var(--border-color)]">{items.length ? items.map(renderStep) : isStreaming ? <div className="inline-flex w-fit items-center gap-[0.55em] py-[0.15em] text-[0.85em] font-medium leading-[1.35] text-zinc-500"><LoadingSweepText text="..." className="loading-sweep-dots" /></div> : null}</div>}
    </div>
  );
}
