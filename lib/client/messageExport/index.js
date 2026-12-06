import { clientText, getClientLocale, localeTag, translate } from "@/lib/shared/i18n.mjs";

const PAGE_W = 1240, PAGE_H = 1754, PDF_W = 595, PDF_H = 842, PAD_X = 96, PAGE_BOTTOM = PAGE_H - 126, CONTENT_W = PAGE_W - PAD_X * 2;
const FONT = '"Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif', MONO = '"Cascadia Mono", Consolas, monospace';
let brandAssetsPromise = null;

export function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href: url, download: fileName });
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const pad2 = (v) => String(v).padStart(2, "0");
const buildFileName = (ext, d = new Date()) => `vectaix-reply-${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}.${ext}`;
const formatExportTime = (date, locale) => new Intl.DateTimeFormat(localeTag(locale), { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(date || new Date());

function getBrandAssets() {
  return (brandAssetsPromise ||= (async () => {
    const res = await fetch("/icon", { cache: "force-cache" });
    if (!res.ok) throw new Error(clientText("加载品牌图标失败", "Could not load the brand icon"));
    const blob = await res.blob();
    return { bytes: new Uint8Array(await blob.arrayBuffer()), bitmap: await createImageBitmap(blob) };
  })().catch((err) => { brandAssetsPromise = null; throw err; }));
}

const isTableSep = (l) => /^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(l || "");
const splitRow = (l) => String(l || "").trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

function parseInlineTokens(text) {
  const tokens = [], re = /(\*\*|__)(.+?)\1|~~(.+?)~~|`([^`]+)`|\[([^\]]+)\]\(([^)]+)\)|([*_])([^*_]+)\7/g, input = String(text || "");
  let last = 0;
  for (let m; (m = re.exec(input)) !== null; last = re.lastIndex) {
    if (m.index > last) tokens.push({ text: input.slice(last, m.index) });
    if (m[2]) tokens.push({ text: m[2], bold: true });
    else if (m[3]) tokens.push({ text: m[3], strike: true });
    else if (m[4]) tokens.push({ text: m[4], code: true });
    else if (m[5]) tokens.push({ text: m[5], href: m[6] });
    else if (m[8]) tokens.push({ text: m[8], italic: true });
  }
  if (last < input.length) tokens.push({ text: input.slice(last) });
  return tokens;
}

const inlinePlain = (text) => parseInlineTokens(text).map((tk) => (tk.href ? `${tk.text} (${tk.href})` : tk.text)).join("");

function parseMarkdownBlocks(content) {
  const lines = String(content || "").replace(/\r\n/g, "\n").trim().split("\n"), blocks = [];
  const isSpecial = (i) => lines[i] == null || !lines[i].trim() || /^\s*(```+|~~~+|#{1,6}\s+|((\*\s*){3,}|(-\s*){3,}|(_\s*){3,})\s*$|>\s?|([-*+]|\d+\.)\s+)/.test(lines[i]) || (lines[i].includes("|") && isTableSep(lines[i + 1]));
  for (let i = 0; i < lines.length; ) {
    const line = lines[i];
    if (!line.trim()) { i += 1; continue; }
    const fence = line.match(/^\s*(```+|~~~+)\s*([^`]*)$/), heading = !fence && line.match(/^(#{1,6})\s+(.*)$/), list = !fence && !heading && line.match(/^\s*(?:([-*+])|(\d+)\.)\s+(.*)$/);
    if (fence) {
      const code = []; for (i += 1; i < lines.length && !lines[i].trim().startsWith(fence[1]); i += 1) code.push(lines[i]);
      if (i < lines.length) i += 1;
      blocks.push({ type: "code", language: fence[2].trim(), content: code.join("\n") });
    } else if (heading) { blocks.push({ type: "heading", level: heading[1].length, text: heading[2].trim() }); i += 1; }
    else if (/^\s*((\*\s*){3,}|(-\s*){3,}|(_\s*){3,})\s*$/.test(line)) { blocks.push({ type: "rule" }); i += 1; }
    else if (line.includes("|") && isTableSep(lines[i + 1])) {
      const header = splitRow(line), rows = [];
      for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes("|"); i += 1) rows.push(splitRow(lines[i]));
      blocks.push({ type: "table", header, rows });
    } else if (/^\s*>\s?/.test(line)) {
      const q = []; for (; i < lines.length && /^\s*>\s?/.test(lines[i]); i += 1) q.push(lines[i].replace(/^\s*>\s?/, ""));
      blocks.push({ type: "quote", text: q.join("\n") });
    } else if (list) {
      const ordered = Boolean(list[2]), sameRe = ordered ? /^\s*\d+\.\s+(.*)$/ : /^\s*[-*+]\s+(.*)$/, items = [];
      let cur = list[3].trim();
      for (i += 1; i < lines.length; i += 1) {
        if (!lines[i].trim()) { i += 1; break; }
        const nx = lines[i].match(sameRe);
        if (nx) { items.push(cur); cur = nx[1].trim(); } else if (isSpecial(i)) break; else cur += ` ${lines[i].trim()}`;
      }
      items.push(cur); blocks.push({ type: "list", ordered, items });
    } else {
      const para = [line.trim()]; for (i += 1; i < lines.length && !isSpecial(i); i += 1) para.push(lines[i].trim());
      blocks.push({ type: "paragraph", text: para.join(" ") });
    }
  }
  return blocks;
}

function wrapText(ctx, text, maxW) {
  const lines = [];
  for (const raw of String(text || "").split("\n")) {
    if (!raw) { lines.push(""); continue; }
    let cur = "";
    for (const ch of raw) { if (cur && ctx.measureText(cur + ch).width > maxW) { lines.push(cur); cur = ch === " " ? "" : ch; } else cur += ch; }
    lines.push(cur);
  }
  return lines.length ? lines : [""];
}

function buildPdfFromImages(images) {
  const enc = new TextEncoder(), count = 2 + images.length * 3, offsets = new Array(count + 1).fill(0);
  const chunks = [new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52, 10, 37, 255, 255, 255, 255, 10])];
  let offset = chunks[0].length;
  const push = (p) => { const b = typeof p === "string" ? enc.encode(p) : p; chunks.push(b); offset += b.length; };
  const obj = (n, parts) => { offsets[n] = offset; push(`${n} 0 obj\n`); parts.forEach(push); push("\nendobj\n"); };
  obj(1, ["<< /Type /Catalog /Pages 2 0 R >>"]);
  obj(2, [`<< /Type /Pages /Count ${images.length} /Kids [${images.map((_, i) => `${5 + i * 3} 0 R`).join(" ")}] >>`]);
  images.forEach((img, i) => {
    const [imgId, cId, pId] = [3 + i * 3, 4 + i * 3, 5 + i * 3], stream = enc.encode(`q\n${PDF_W} 0 0 ${PDF_H} 0 0 cm\n/Im${i + 1} Do\nQ`);
    obj(imgId, [`<< /Type /XObject /Subtype /Image /Width ${PAGE_W} /Height ${PAGE_H} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.length} >>\nstream\n`, img, "\nendstream"]);
    obj(cId, [`<< /Length ${stream.length} >>\nstream\n`, stream, "\nendstream"]);
    obj(pId, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PDF_W} ${PDF_H}] /Resources << /XObject << /Im${i + 1} ${imgId} 0 R >> >> /Contents ${cId} 0 R >>`]);
  });
  const xref = offset;
  push(`xref\n0 ${count + 1}\n0000000000 65535 f \n`);
  for (let i = 1; i <= count; i += 1) push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${count + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(chunks, { type: "application/pdf" });
}

async function buildPdfBlob(blocks, exportedAt, labels) {
  const { bitmap } = await getBrandAssets();
  if (document.fonts?.ready) await document.fonts.ready;
  const pages = []; let ctx, y = 0;
  const startPage = (first) => {
    const canvas = Object.assign(document.createElement("canvas"), { width: PAGE_W, height: PAGE_H });
    ctx = canvas.getContext("2d"); pages.push(canvas);
    ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    ctx.fillStyle = "#f4f8ff"; ctx.fillRect(0, 0, PAGE_W, first ? 220 : 128);
    ctx.textBaseline = "top"; ctx.drawImage(bitmap, PAD_X, first ? 58 : 38, first ? 68 : 40, first ? 68 : 40);
    ctx.fillStyle = "#0f172a"; ctx.font = `700 ${first ? 48 : 26}px ${FONT}`; ctx.fillText(labels.brand, PAD_X + (first ? 90 : 56), first ? 56 : 42);
    ctx.fillStyle = "#52637a"; ctx.font = `400 ${first ? 24 : 18}px ${FONT}`;
    ctx.fillText(first ? `${labels.subtitle} · ${formatExportTime(exportedAt, labels.locale)}` : labels.subtitle, PAD_X + (first ? 92 : 56), first ? 114 : 74);
    ctx.strokeStyle = "#dbe7f7"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(PAD_X, first ? 220 : 128); ctx.lineTo(PAGE_W - PAD_X, first ? 220 : 128); ctx.stroke();
    ctx.fillStyle = "#8fa0b7"; ctx.font = `400 20px ${FONT}`; ctx.textAlign = "right";
    ctx.fillText(labels.t("第 {page} 页", "Page {page}", { page: labels.formatNumber(pages.length) }), PAGE_W - PAD_X, PAGE_H - 72);
    ctx.textAlign = "left"; y = first ? 260 : 164;
  };
  const ensure = (h) => { if (y + h > PAGE_BOTTOM) startPage(false); };
  const drawLines = (text, { x = PAD_X, w = CONTENT_W, lh = 40, color = "#1f2937", font = `400 27px ${FONT}`, after = 18 } = {}) => {
    ctx.font = font;
    for (const line of wrapText(ctx, text, w)) { ensure(lh + 10); ctx.font = font; ctx.fillStyle = color; ctx.textBaseline = "top"; if (line) ctx.fillText(line, x, y); y += lh; }
    y += after;
  };
  startPage(true);
  for (const b of blocks) {
    if (b.type === "paragraph") drawLines(inlinePlain(b.text));
    else if (b.type === "heading") {
      const sz = [44, 38, 32, 28, 26, 24][b.level - 1] || 24, lh = sz + 12; ensure(lh + 30);
      if (b.level <= 2) { ctx.fillStyle = "#5b8def"; ctx.fillRect(PAD_X, y + 6, 8, lh - 10); }
      drawLines(inlinePlain(b.text), { x: PAD_X + (b.level <= 2 ? 22 : 0), w: CONTENT_W - (b.level <= 2 ? 22 : 0), font: `700 ${sz}px ${FONT}`, lh, after: 14, color: "#0f172a" });
    } else if (b.type === "rule") { ensure(22); ctx.strokeStyle = "#d9e6f5"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(PAD_X, y + 6); ctx.lineTo(PAGE_W - PAD_X, y + 6); ctx.stroke(); y += 22; }
    else if (b.type === "list") { b.items.forEach((item, idx) => drawLines(`${b.ordered ? `${labels.formatNumber(idx + 1)}.` : "•"} ${inlinePlain(item)}`, { x: PAD_X + 18, w: CONTENT_W - 18, lh: 38, after: 8 })); y += 8; }
    else if (b.type === "quote" || b.type === "code") {
      const isCode = b.type === "code", font = isCode ? `400 23px ${MONO}` : `400 25px ${FONT}`, lh = isCode ? 33 : 36; ctx.font = font;
      const lines = wrapText(ctx, isCode ? b.content : inlinePlain(b.text), CONTENT_W - 60);
      for (let start = 0; start < lines.length; ) {
        const chunk = lines.slice(start, start + Math.max(1, Math.floor((PAGE_BOTTOM - y - 56) / lh))), boxH = chunk.length * lh + 32; ensure(boxH + 10);
        ctx.fillStyle = isCode ? "#0f172a" : "#f8fbff"; ctx.fillRect(PAD_X, y, CONTENT_W, boxH);
        if (!isCode) { ctx.fillStyle = "#7da9ff"; ctx.fillRect(PAD_X, y, 6, boxH); }
        ctx.fillStyle = isCode ? "#e5eefc" : "#32465f"; ctx.font = font;
        chunk.forEach((line, idx) => { if (line) ctx.fillText(line, PAD_X + 26, y + 16 + idx * lh); });
        y += boxH + 14; start += chunk.length;
      }
    } else if (b.type === "table") {
      const rows = [b.header, ...b.rows], cols = Math.max(...rows.map((r) => r.length)), colW = Math.floor(CONTENT_W / Math.max(1, cols));
      rows.forEach((row, ri) => {
        ctx.font = ri === 0 ? `600 23px ${FONT}` : `400 22px ${FONT}`;
        const cells = Array.from({ length: cols }, (_, ci) => wrapText(ctx, inlinePlain(row[ci] || "").trim(), colW - 20)), rh = Math.max(...cells.map((c) => c.length)) * 30 + 20;
        ensure(rh + 8);
        cells.forEach((lines, ci) => {
          const cx = PAD_X + ci * colW;
          ctx.fillStyle = ri === 0 ? "#eef4ff" : ri % 2 === 0 ? "#ffffff" : "#f9fbff"; ctx.fillRect(cx, y, colW - 2, rh);
          ctx.strokeStyle = "#dde6f2"; ctx.lineWidth = 1; ctx.strokeRect(cx, y, colW - 2, rh);
          ctx.fillStyle = ri === 0 ? "#173152" : "#1f2937";
          lines.forEach((line, li) => { if (line) ctx.fillText(line, cx + 10, y + 10 + li * 30); });
        });
        y += rh + 4;
      });
      y += 12;
    }
  }
  return buildPdfFromImages(pages.map((p) => Uint8Array.from(atob(p.toDataURL("image/jpeg", 0.92).split(",")[1] || ""), (c) => c.charCodeAt(0))));
}

async function buildDocxBlob(blocks, exportedAt, labels) {
  const [{ bytes }, { AlignmentType, BorderStyle, Document, HeadingLevel, ImageRun, Packer, Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, UnderlineType, WidthType }] = await Promise.all([getBrandAssets(), import("docx")]);
  const P = (o) => new Paragraph(o), R = (text, o) => new TextRun({ text, ...o }), shade = (fill) => ({ type: ShadingType.CLEAR, fill });
  const runs = (text, base = {}) => (parseInlineTokens(text).length ? parseInlineTokens(text) : [{ text: " " }]).map((tk) => R(tk.href ? `${tk.text} (${tk.href})` : tk.text, { ...base, ...(tk.bold && { bold: true }), ...(tk.italic && { italics: true }), ...(tk.strike && { strike: true }), ...(tk.code && { font: "Consolas", shading: shade("EEF2F7") }), ...(tk.href && { color: "2563EB", underline: { type: UnderlineType.SINGLE } }) }));
  const children = [
    P({ alignment: AlignmentType.CENTER, spacing: { after: 100 }, children: [new ImageRun({ data: bytes, type: "png", transformation: { width: 52, height: 52 } })] }),
    P({ alignment: AlignmentType.CENTER, spacing: { after: 80 }, children: [R(labels.brand, { bold: true, size: 54, color: "0F172A" })] }),
    P({ alignment: AlignmentType.CENTER, spacing: { after: 200 }, border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: "D7E2F0" } }, children: [R(`${labels.subtitle} · ${formatExportTime(exportedAt, labels.locale)}`, { size: 24, color: "5B6C84" })] }),
  ];
  const headings = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3];
  for (const b of blocks) {
    if (b.type === "heading") children.push(P({ heading: headings[Math.min(2, b.level - 1)], spacing: { before: 200, after: 100 }, children: runs(b.text, { bold: true, color: "0F172A", size: [36, 32, 28][Math.min(2, b.level - 1)] }) }));
    else if (b.type === "paragraph") children.push(P({ spacing: { after: 110, line: 340 }, children: runs(b.text, { size: 22, color: "1F2937" }) }));
    else if (b.type === "rule") children.push(P({ spacing: { after: 120 }, border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: "DCE7F4" } } }));
    else if (b.type === "quote") b.text.split("\n").forEach((l) => children.push(P({ indent: { left: 420 }, spacing: { before: 60, after: 80, line: 320 }, border: { left: { style: BorderStyle.SINGLE, size: 18, space: 12, color: "7DA9FF" } }, shading: shade("F8FBFF"), children: runs(l, { size: 21, color: "32465F" }) })));
    else if (b.type === "list") b.items.forEach((item, idx) => children.push(P({ indent: { left: 420 }, spacing: { after: 60, line: 320 }, children: [R(b.ordered ? `${idx + 1}. ` : "• ", { bold: true, size: 22, color: "335C9B" }), ...runs(item, { size: 22, color: "1F2937" })] })));
    else if (b.type === "code") {
      if (b.language) children.push(P({ spacing: { before: 100, after: 40 }, children: [R(b.language.toUpperCase(), { size: 18, bold: true, color: "94A3B8" })] }));
      children.push(P({ spacing: { after: 150, line: 280 }, shading: shade("0F172A"), indent: { left: 180, right: 180 }, children: b.content.split("\n").flatMap((l, i, arr) => [R(l || " ", { font: "Consolas", size: 20, color: "E5EDF8" }), ...(i < arr.length - 1 ? [new TextRun({ break: 1 })] : [])]) }));
    } else if (b.type === "table") {
      const allRows = [b.header, ...b.rows], cols = Math.max(...allRows.map((r) => r.length));
      children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: allRows.map((row, ri) => new TableRow({ children: Array.from({ length: cols }, (_, ci) => new TableCell({ shading: shade(ri === 0 ? "EEF4FF" : ri % 2 === 0 ? "F9FBFF" : "FFFFFF"), children: [P({ children: runs(row[ci] || "", { size: ri === 0 ? 22 : 21, bold: ri === 0, color: ri === 0 ? "173152" : "1F2937" }) })] })) })) }), P({ spacing: { after: 90 } }));
    }
  }
  return Packer.toBlob(new Document({ creator: labels.brand, title: labels.brand, sections: [{ children }] }));
}

export async function exportMessageContent(format, content) {
  const locale = getClientLocale(), t = (zh, en, values) => translate(locale, zh, en, values);
  const labels = { locale, t, brand: "Vectaix AI", subtitle: t("AI 回复导出", "AI reply export"), formatNumber: (v) => new Intl.NumberFormat(localeTag(locale)).format(v) };
  const text = String(content || "").replace(/\r\n/g, "\n").trim();
  if (!text) throw new Error(t("这条回复暂无可导出的内容", "This reply has no content to export"));
  const now = new Date();
  if (format === "markdown") {
    const md = `<div align="center">\n  <img src="${window.location.origin}/icon" alt="${labels.brand}" width="72" height="72" />\n  <h1>${labels.brand}</h1>\n  <p>${labels.subtitle}</p>\n</div>\n\n> ${t("导出时间：{time}", "Exported: {time}", { time: formatExportTime(now, locale) })}\n\n---\n\n${text}\n`;
    downloadBlob(new Blob([md], { type: "text/markdown;charset=utf-8" }), buildFileName("md", now)); return;
  }
  const blocks = parseMarkdownBlocks(text);
  if (format === "pdf") { downloadBlob(await buildPdfBlob(blocks, now, labels), buildFileName("pdf", now)); return; }
  if (format === "docx") { downloadBlob(await buildDocxBlob(blocks, now, labels), buildFileName("docx", now)); return; }
  throw new Error(t("请选择 Markdown、PDF 或 Word 格式", "Choose Markdown, PDF, or Word format"));
}
