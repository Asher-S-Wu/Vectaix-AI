const STATUSES = new Set(["pending", "in_progress", "completed"]);
export function validatePlan(steps) {
  if (!Array.isArray(steps) || !steps.length || steps.length > 12) throw new Error("计划需要包含 1 到 12 个步骤");
  const ids = new Set(); let active = 0;
  const plan = steps.map((s) => {
    if (!s || typeof s.id !== "string" || !/^[a-zA-Z0-9_-]{1,40}$/.test(s.id) || ids.has(s.id)) throw new Error("计划步骤编号无效或重复");
    if (typeof s.title !== "string" || !s.title.trim() || s.title.length > 200) throw new Error("计划步骤需要填写 200 字以内的标题");
    if (!STATUSES.has(s.status)) throw new Error("计划步骤状态无效");
    ids.add(s.id); if (s.status === "in_progress") active++;
    return { id: s.id, title: s.title.trim(), status: s.status };
  });
  if (active > 1) throw new Error("每次集中执行一个计划步骤");
  return plan;
}
export const contextBudget = (m) => Math.max(1024, Math.floor((m.contextWindow - Math.min(m.maxOutputTokens, Math.max(1024, Math.floor(m.contextWindow * 0.2)))) * 0.8));
