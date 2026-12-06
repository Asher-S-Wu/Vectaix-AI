import WorkspaceDocument from "@/models/WorkspaceDocument";
import WorkbenchTask from "@/models/WorkbenchTask";
import { defineTaskTool, textParameter } from "./tools.js";
import { createTaskArtifact, requireReadableProjectDocument } from "./documents.js";
import { appendTaskEvent } from "./events.js";

const colIdx = (cols, col) => { const i = cols.indexOf(col); if (typeof col !== "string" || i < 0) throw new Error(`表格中不存在列：${String(col)}`); return i; };
const selCols = (cols, list) => { if (!Array.isArray(list) || !list.length || new Set(list).size !== list.length) throw new Error("请选择不重复的列名"); return list.map((c) => colIdx(cols, c)); };
const num = (v) => { if ((typeof v !== "number" && (typeof v !== "string" || !v.trim())) || !Number.isFinite(Number(v))) throw new Error("计算列存在空值或非数字，请先筛选整理"); return Number(v); };
const checkKeys = (o, ks) => { if (Object.keys(o).some((k) => !ks.includes(k))) throw new Error("表格操作包含不支持的参数"); };
const OPS = { empty: (c) => c === null || c === "", not_empty: (c) => c !== null && c !== "", eq: (c, v) => c === v, ne: (c, v) => c !== v, contains: (c, v) => String(c ?? "").includes(String(v)), gt: (c, v) => num(c) > num(v), gte: (c, v) => num(c) >= num(v), lt: (c, v) => num(c) < num(v), lte: (c, v) => num(c) <= num(v) };
const HANDLERS = {
  select: (op, cols, rows) => { checkKeys(op, ["type", "columns"]); const idx = selCols(cols, op.columns); return [op.columns.slice(), rows.map((r) => idx.map((i) => r[i]))]; },
  filter: (op, cols, rows) => {
    checkKeys(op, ["type", "column", "operator", "value"]); const i = colIdx(cols, op.column), fn = OPS[op.operator];
    if (!fn) throw new Error("筛选条件不支持");
    if (op.value !== null && !["number", "string", "boolean"].includes(typeof op.value) && !["empty", "not_empty"].includes(op.operator)) throw new Error("筛选值必须是文字、数字、布尔值或空值");
    return [cols, rows.filter((r) => fn(r[i], op.value))];
  },
  sort: (op, cols, rows) => {
    checkKeys(op, ["type", "column", "direction", "numeric"]); const i = colIdx(cols, op.column);
    if (!["asc", "desc"].includes(op.direction) || typeof op.numeric !== "boolean") throw new Error("排序须指定 asc/desc 及 numeric 开关");
    if (op.numeric) rows.forEach((r) => num(r[i]));
    return [cols, rows.sort((a, b) => (op.direction === "desc" ? -1 : 1) * (op.numeric ? num(a[i]) - num(b[i]) : String(a[i] ?? "").localeCompare(String(b[i] ?? ""), "zh-CN")))];
  },
  deduplicate: (op, cols, rows) => { checkKeys(op, ["type", "columns"]); const idx = selCols(cols, op.columns), seen = new Set(); return [cols, rows.filter((r) => { const k = JSON.stringify(idx.map((i) => r[i])); return seen.has(k) ? false : (seen.add(k), true); })]; },
  group: (op, cols, rows) => {
    checkKeys(op, ["type", "by", "aggregations"]);
    if (!Array.isArray(op.by) || new Set(op.by).size !== op.by.length) throw new Error("分组列格式不正确");
    if (!Array.isArray(op.aggregations) || !op.aggregations.length || op.aggregations.length > 20) throw new Error("分组须提供 1 至 20 个汇总项");
    const idx = op.by.map((c) => colIdx(cols, c)), aggs = op.aggregations.map((a) => {
      if (!a || typeof a !== "object" || Array.isArray(a)) throw new Error("汇总项格式不正确");
      checkKeys(a, ["op", "column", "as"]);
      if (!["count", "sum"].includes(a.op) || typeof a.as !== "string" || !a.as.trim() || a.as.length > 200) throw new Error("汇总仅支持 count/sum，并须指定结果列名 as");
      return { ...a, index: a.op === "sum" ? colIdx(cols, a.column) : null };
    }), nextCols = [...op.by, ...aggs.map((a) => a.as)], groups = new Map();
    if (new Set(nextCols).size !== nextCols.length) throw new Error("汇总结果列名不能重复");
    for (const r of rows) { const kv = idx.map((i) => r[i]), k = JSON.stringify(kv), g = groups.get(k) ?? groups.set(k, [...kv, ...aggs.map(() => 0)]).get(k); aggs.forEach((a, j) => { if (!Number.isFinite((g[idx.length + j] += a.op === "count" ? 1 : num(r[a.index])))) throw new Error("汇总数值超过可处理范围"); }); }
    return [nextCols, [...groups.values()]];
  },
};
function transform(initial, operations, signal) {
  let columns = initial.columns.slice(), rows = initial.rows.map((r) => r.slice());
  if (!Array.isArray(operations) || !operations.length || operations.length > 20) throw new Error("请提供 1 至 20 个表格整理操作");
  for (const op of operations) {
    signal.throwIfAborted();
    if (!op || typeof op !== "object" || Array.isArray(op)) throw new Error("表格操作格式不正确");
    if (!Object.hasOwn(HANDLERS, op.type)) throw new Error("支持选列、筛选、排序、去重、分组计数和求和，不支持任意代码");
    [columns, rows] = HANDLERS[op.type](op, columns, rows);
  }
  return { columns, rows };
}
export async function registerTableTools({ registry, task, signal, assertActive }) {
  const userId = String(task.userId), projectId = task.projectId ? String(task.projectId) : null, conversationId = String(task.conversationId);
  async function load(fileId, sheet) {
    await assertActive();
    if (typeof fileId !== "string" || typeof sheet !== "string") throw new Error("文件和工作表编号不正确");
    await requireReadableProjectDocument({ userId, projectId, conversationId, fileId });
    const doc = await WorkspaceDocument.findOne({ userId, fileId }).select("tables").lean();
    if (!doc?.tables?.length) throw new Error("该资料没有可整理的 Excel 或 CSV 表格");
    if (!sheet) return { sheets: doc.tables.map((t) => ({ name: t.name, headerRow: t.rows[0].rowNumber, rowCount: t.rows.length - 1 })) };
    const table = doc.tables.find((i) => i.name === sheet);
    if (!table) throw new Error("工作表不存在，请先查看工作表名称");
    const columns = table.rows[0].values.map((v) => (v === null ? "" : String(v))), rows = table.rows.slice(1).map((r) => r.values);
    if (columns.some((v) => !v.trim()) || new Set(columns).size !== columns.length) throw new Error("表头包含空白或重复列名，请整理源文件后上传");
    if (rows.some((r) => r.length !== columns.length)) throw new Error("表格行列数量不一致");
    return { columns, rows, source: { fileId, sheet, headerRow: table.rows[0].rowNumber } };
  }
  registry.add(defineTaskTool("inspect_table", "查看项目中已上传 Excel/CSV 的真实表格。sheet传空字符串列出工作表；指定工作表返回列名、数据行数和前20行。第一个非空行作为表头；CSV工作表名称是CSV。", { fileId: textParameter("文件编号"), sheet: textParameter("工作表名称；空字符串用于列出工作表") }, async ({ fileId, sheet }) => { const t = await load(fileId, sheet); return sheet ? { source: t.source, columns: t.columns, rowCount: t.rows.length, previewRows: t.rows.slice(0, 20) } : t; }));
  registry.add(defineTaskTool(
    "transform_table",
    "对项目Excel/CSV原始数据按顺序整理并导出。operationsJson是操作数组：select{columns}；filter{column,operator:eq/ne/contains/gt/gte/lt/lte/empty/not_empty,value}，eq/ne严格匹配类型；sort{column,direction:asc/desc,numeric:布尔值}；deduplicate{columns}保留首行；group{by:列名数组,aggregations:[{op:count,as:结果列名},{op:sum,column:原列名,as:结果列名}]}。每项必须有type。只使用文件真实数据，不接受脚本或自行编造的行。",
    { fileId: textParameter("文件编号"), sheet: textParameter("工作表名称，CSV为CSV"), operationsJson: textParameter("声明式操作的JSON数组，最多20项"), name: textParameter("结果文件名"), format: textParameter("xlsx或csv") },
    async ({ fileId, sheet, operationsJson, name, format }) => {
    if (!sheet || !["xlsx", "csv"].includes(format)) throw new Error("请指定工作表和 xlsx/csv 导出格式");
    const table = await load(fileId, sheet), operations = JSON.parse(operationsJson), result = transform(table, operations, signal);
    await assertActive();
    const file = await createTaskArtifact({ userId, projectId, conversationId, taskId: String(task._id), name, format, ...result });
    await WorkbenchTask.updateOne({ _id: task._id, userId }, { $push: { artifacts: file } });
    await appendTaskEvent(task, "artifact", `已整理表格并生成 ${file.name}`, { ...file, source: table.source, operations, inputRows: table.rows.length, outputRows: result.rows.length });
    return { file, source: table.source, columns: result.columns, rowCount: result.rows.length, previewRows: result.rows.slice(0, 20) };
  }));
}
