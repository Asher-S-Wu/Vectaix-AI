const { parentPort, workerData } = require("node:worker_threads");
const yauzl = require("yauzl"), ExcelJS = require("exceljs"), { parse } = require("csv-parse/sync");
const err = (message, status = 400) => Object.assign(new Error(message), { status });

const inspectXlsx = (buffer) => new Promise((resolve, reject) => yauzl.fromBuffer(buffer, { lazyEntries: true, validateEntrySizes: true }, (e, zip) => {
  if (e) return reject(err("文档损坏或格式不正确"));
  let entries = 0, declared = 0, measured = 0, ok = false, failed = false;
  const fail = () => { if (!failed) { failed = true; zip.close(); reject(err("文档损坏、已加密或解压内容超过限制")); } };
  zip.on("error", fail).on("end", () => { if (!failed) ok ? resolve() : fail(); }).on("entry", (entry) => {
    if (++entries > 2000 || (declared += entry.uncompressedSize) > 40 * 1024 * 1024 || (entry.generalPurposeBitFlag & 1) || entry.uncompressedSize > 200 * Math.max(1, entry.compressedSize)) return fail();
    if (entry.fileName === "xl/workbook.xml") ok = true;
    if (entry.fileName.endsWith("/")) return zip.readEntry();
    zip.openReadStream(entry, (se, s) => {
      if (se) return fail();
      s.on("data", (c) => { if ((measured += c.length) > 40 * 1024 * 1024) { s.destroy(); fail(); } }).on("error", fail).on("end", () => { if (!failed) zip.readEntry(); });
    });
  });
  zip.readEntry();
}));

const decodeText = (buf) => { try { const t = new TextDecoder("utf-8", { fatal: true }).decode(buf); if (t.includes("\0")) throw new Error(); return t; } catch { throw err("文本文件必须为 UTF-8 编码，且不能包含二进制内容"); } };

async function extractDocument(buffer, extension) {
  const chunks = [], tables = []; let textLen = 0, cellCount = 0;
  const addChunk = (loc, val) => {
    const t = String(val).trim(); if (!t) return;
    if ((textLen += t.length) > 2_000_000) throw err("文档文字超过 200 万字，请拆分后上传");
    for (let i = 0; i < t.length; i += 4000) {
      chunks.push({ locator: t.length > 4000 ? `${loc}（第 ${Math.floor(i / 4000) + 1} 段）` : loc, text: t.slice(i, i + 4000) });
      if (chunks.length > 10_000) throw err("文档内容块过多，请拆分后上传");
    }
  };
  const keepRow = (tbl, rowNumber, values) => { if ((cellCount += values.length) > 200000) throw err("表格最多支持 20 万个单元格，请拆分后上传"); tbl.rows.push({ rowNumber, values }); };
  try {
    if (extension === "xlsx") {
      await inspectXlsx(buffer);
      const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buffer);
      if (wb.worksheets.length > 100) throw err("工作表不能超过 100 个");
      wb.eachSheet((sheet) => {
        if (sheet.rowCount > 50000 || sheet.columnCount > 200) throw err("工作表最多支持 5 万行、200 列");
        const tbl = { name: sheet.name, rows: [] };
        sheet.eachRow((row, rowNumber) => {
          const cells = [];
          for (let col = 1; col <= sheet.columnCount; col++) {
            const c = row.getCell(col);
            if (c.value === null || ["string", "number", "boolean"].includes(typeof c.value)) cells.push(c.value);
            else if (c.value instanceof Date) cells.push(c.value.toISOString());
            else if (c.formula) { if (c.result === undefined || (c.result !== null && !["string", "number", "boolean"].includes(typeof c.result))) throw err("表格公式没有可读取的计算结果，请在 Excel 中计算并保存后上传"); cells.push(c.result); }
            else cells.push(c.text);
          }
          keepRow(tbl, rowNumber, cells); addChunk(`工作表「${sheet.name}」第 ${rowNumber} 行`, cells.join("\t"));
        });
        if (tbl.rows.length) tables.push(tbl);
      });
    } else if (extension === "csv") {
      const rows = parse(decodeText(buffer), { bom: true, max_record_size: 100000 }), tbl = { name: "CSV", rows: [] };
      if (rows.length > 50000) throw err("CSV 最多支持 5 万行");
      rows.forEach((r, i) => { if (r.length > 200) throw err("CSV 最多支持 200 列"); keepRow(tbl, i + 1, r); addChunk(`第 ${i + 1} 行`, r.join("\t")); });
      tables.push(tbl);
    } else decodeText(buffer).split(/\r?\n/).forEach((l, i) => addChunk(`第 ${i + 1} 行`, l));
  } catch (e) { if (e.status) throw e; throw err("文档无法读取，请检查文件是否损坏或已加密"); }
  if (!chunks.length) throw err("文档没有可读取的内容");
  return { chunks, tables };
}
extractDocument(Buffer.from(workerData.buffer), workerData.extension).then((d) => parentPort.postMessage(d), (e) => parentPort.postMessage({ error: e.message, status: e.status || 400 }));
