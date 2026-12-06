"use client";
import { useI18n } from "@/lib/client/i18n";
import NextImage from "next/image";
import { useState, useEffect, useRef, cloneElement } from "react";
import ReactMarkdown from "react-markdown";
import remarkMath from "remark-math";
import remarkGfm from "remark-gfm";
import rehypeKatex from "rehype-katex";
import rehypeHighlight from "rehype-highlight";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import { Copy, Check } from "lucide-react";

const baseCodeAttrs = Array.isArray(defaultSchema.attributes?.code) ? [...defaultSchema.attributes.code] : [];
const classIdx = baseCodeAttrs.findIndex((e) => Array.isArray(e) && e[0] === "className");
if (classIdx >= 0) baseCodeAttrs[classIdx] = ["className", ...baseCodeAttrs[classIdx].slice(1), "math-inline", "math-display"];
else baseCodeAttrs.push(["className", "math-inline", "math-display"]);
const sanitizeSchema = { ...defaultSchema, attributes: { ...defaultSchema.attributes, code: baseCodeAttrs } };

const extractText = (node) => (node == null || typeof node === "boolean" ? "" : typeof node === "string" || typeof node === "number" ? String(node) : Array.isArray(node) ? node.map(extractText).join("") : extractText(node.props?.children));

function CodeCopyButton({ text }) {
  const { t } = useI18n();
  const [state, setState] = useState("idle");
  const timerRef = useRef(null);
  useEffect(() => () => clearTimeout(timerRef.current), []);
  const handleCopy = async () => {
    clearTimeout(timerRef.current);
    try { await navigator.clipboard.writeText(text); setState("copied"); } catch { setState("failed"); }
    timerRef.current = setTimeout(() => setState("idle"), 2000);
  };
  return (
    <button type="button" onClick={handleCopy} aria-live="polite" className="flex min-h-8 items-center gap-1.5 rounded-md px-2 transition-colors hover:bg-white/10 hover:text-[#F2F5F2]">
      {state === "copied" ? <Check size={13} /> : <Copy size={13} />}
      <span>{state === "copied" ? t("已复制", "Copied") : state === "failed" ? t("复制失败", "Copy failed") : t("复制", "Copy")}</span>
    </button>
  );
}

export default function Markdown({ children, className = "", enableHighlight = true, enableMath = false }) {
  const { t } = useI18n();
  const prevRef = useRef(enableHighlight);
  const [highlight, setHighlight] = useState(enableHighlight);
  useEffect(() => {
    const delayed = !prevRef.current && enableHighlight;
    prevRef.current = enableHighlight;
    if (!delayed) { setHighlight(enableHighlight); return; }
    const timer = setTimeout(() => setHighlight(true), 50);
    return () => clearTimeout(timer);
  }, [enableHighlight]);
  return (
    <div className={`prose max-w-none ${className}`}>
      <ReactMarkdown
        remarkPlugins={enableMath ? [remarkMath, remarkGfm] : [remarkGfm]}
        rehypePlugins={[[rehypeSanitize, sanitizeSchema], ...(enableMath ? [[rehypeKatex, { strict: "ignore" }]] : []), ...(highlight ? [rehypeHighlight] : [])]}
        components={{
          img: ({ node: _n, src, alt, width: _w, height: _h, ...p }) => <NextImage {...p} src={src} alt={alt || t("图片", "Image")} width={0} height={0} sizes="100vw" unoptimized loading="lazy" className="h-auto w-auto max-w-full rounded-lg" />,
          a: ({ node: _n, href, children: c, ...p }) => <a {...p} href={href} {...(typeof href === "string" && /^https?:\/\//i.test(href) ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{c}</a>,
          table: ({ children: c, ...p }) => <div className="table-scroll-wrapper"><table {...p}>{c}</table></div>,
          th: ({ children: c, ...p }) => <th {...p}><div className="table-cell-inner">{c}</div></th>,
          td: ({ children: c, ...p }) => <td {...p}><div className="table-cell-inner">{c}</div></td>,
          code: ({ node: _n, className: cls, children: c, ...p }) => <code className={cls} {...p}>{c}</code>,
          pre: ({ children: c }) => {
            const codeEl = (Array.isArray(c) ? c : [c]).find((el) => el && typeof el === "object" && el.props);
            if (!codeEl) return <pre>{c}</pre>;
            const codeClass = codeEl.props.className || "", lang = /language-(\w+)/.exec(codeClass)?.[1] || "";
            return (
              <div className="code-block my-4 overflow-hidden rounded-xl">
                <div className="flex items-center justify-between gap-3 px-4 py-1.5 text-xs text-[#9AAAA0]"><span>{lang || t("代码", "Code")}</span><CodeCopyButton text={extractText(codeEl.props.children).replace(/\n$/, "")} /></div>
                <pre className="fade-scrollbar !m-0 overflow-x-auto !rounded-none !border-0 !bg-transparent !px-4 !pb-4 !pt-1">{cloneElement(codeEl, { className: `${codeClass} !bg-transparent text-[13.5px] leading-relaxed`.trim() })}</pre>
              </div>
            );
          },
        }}
      >{children}</ReactMarkdown>
    </div>
  );
}
