import path from "node:path";
import crypto from "node:crypto";
import mongoose from "mongoose";
import YAML from "yaml";
import WorkbenchSkill from "@/models/WorkbenchSkill";
import SkillAsset from "@/models/SkillAsset";
import { requireObjectId, workbenchError } from "@/lib/server/workbench/apiHelpers";
import { inspectUploadedFile } from "@/lib/server/storage/fileInspection";
import { assetPath } from "./archive.mjs";
import { normalizeSkillSource, validateSkillSlug, skillWorkspace, withSkillOperation, runSkillsCli, readInstalledSkills, SKILLS_CLI_VERSION } from "./cli.js";

const SCRIPT_RE = /\.(?:sh|bash|py|js|mjs|cjs|ts|ps1|bat|exe|wasm)$/i, TEXT_EXT_RE = /^(md|txt|json|yaml|yml|csv|xml|html|css|js|ts|py|sh|mjs|cjs|bash|ps1|svg)$/;
export async function migrateGlobalSkills() {
  for (const [M, old] of [[WorkbenchSkill, "userId_1_builtinKey_1"], [SkillAsset, "userId_1_skillId_1_path_1"]]) { await M.createCollection(); if ((await M.collection.indexes()).some((i) => i.name === old)) await M.collection.dropIndex(old); }
  await Promise.all([WorkbenchSkill.deleteMany({ managed: { $ne: true } }), SkillAsset.deleteMany({ revision: { $exists: false } }), WorkbenchSkill.createIndexes(), SkillAsset.createIndexes()]);
}
function parseSkill(content) {
  if (typeof content !== "string" || !content.trim() || content.length > 200000) throw workbenchError("技能内容不能为空，且最多 20 万字");
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  if (!match) throw workbenchError("技能缺少完整的 YAML 文件头");
  const metadata = YAML.parse(match[1], { maxAliasCount: 20 });
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) throw workbenchError("技能文件头必须包含名称与介绍");
  const { name, description } = metadata;
  if (typeof name !== "string" || !name.trim() || name.length > 100) throw workbenchError("技能名称最多 100 字");
  if (typeof description !== "string" || !description.trim() || description.length > 2000) throw workbenchError("技能介绍最多 2000 字");
  return { name: name.trim(), description: description.trim(), content, metadata };
}
export const listEnabledSkills = () => WorkbenchSkill.find({ managed: true, enabled: true }).select("-content -metadata -revision").sort({ name: 1 }).lean();
export const listManagedSkills = async () => ({ skills: await WorkbenchSkill.find({ managed: true }).select("-content -metadata -revision").sort({ name: 1 }).lean(), cli: { name: "Skills CLI", version: SKILLS_CLI_VERSION } });
export async function requireSkill(id) { const s = await WorkbenchSkill.findOne({ _id: requireObjectId(id), managed: true }); if (!s) throw workbenchError("技能不存在", 404); return s; }
export const skillAssets = async (id) => SkillAsset.find({ skillId: id, revision: (await requireSkill(id)).revision }).select("path size executable").sort({ path: 1 }).lean();
export async function readSkillAsset(id, reqPath) { const a = await SkillAsset.findOne({ skillId: id, revision: (await requireSkill(id)).revision, path: assetPath(reqPath) }); if (!a) throw workbenchError("技能附件不存在", 404); return a; }

export async function publishInstalledSkills(source, installed) {
  source = normalizeSkillSource(source);
  const prepared = installed.map(({ slug, files }) => ({ slug: validateSkillSlug(slug), files, parsed: parseSkill(files.get("SKILL.md")?.toString("utf8")) }));
  if (!prepared.length) throw workbenchError("仓库中没有找到可安装的技能");
  const conflicts = await WorkbenchSkill.find({ managed: true, slug: { $in: prepared.map((i) => i.slug) }, "source.url": { $ne: source } }).select("name").lean();
  if (conflicts.length) throw workbenchError(`已安装其他来源的同名技能：${conflicts.map((i) => i.name).join("、")}。请先移除同名技能`, 409);
  for (const { slug, files, parsed } of prepared) {
    const skillId = (await WorkbenchSkill.findOne({ managed: true, slug }))?._id || new mongoose.Types.ObjectId(), revision = crypto.randomUUID();
    const assets = [...files].filter(([n]) => n !== "SKILL.md").map(([n, data]) => ({ skillId, revision, path: assetPath(n), data, size: data.length, executable: SCRIPT_RE.test(n) }));
    try {
      if (assets.length) await SkillAsset.insertMany(assets);
      await WorkbenchSkill.updateOne({ _id: skillId }, { $set: { ...parsed, slug, managed: true, revision, source: { type: "github", url: source, importedAt: new Date() } }, $setOnInsert: { enabled: true } }, { upsert: true, runValidators: true });
    } catch (e) { await SkillAsset.deleteMany({ skillId, revision }); throw e; }
    await SkillAsset.deleteMany({ skillId, revision: { $ne: revision } });
  }
  return listManagedSkills();
}
export async function installManagedSkills({ source, skill }) {
  source = normalizeSkillSource(source);
  if (skill !== undefined && skill !== "") validateSkillSlug(skill);
  return withSkillOperation(async () => {
    const ws = skillWorkspace(source), output = await runSkillsCli(["add", source, "--agent", "codex", "--skill", skill || "*", "--yes", "--copy"], ws);
    const installed = await readInstalledSkills(ws), selected = skill ? installed.filter((i) => i.slug === skill) : installed;
    if (skill && !selected.length) throw workbenchError("Skills CLI 未安装指定技能，请核对技能名称");
    return { ...await publishInstalledSkills(source, selected), output };
  });
}
export const updateManagedSkill = (id) => withSkillOperation(async () => {
  const s = await requireSkill(id), ws = skillWorkspace(s.source.url), output = await runSkillsCli(["update", s.slug, "--project", "--yes"], ws);
  const selected = (await readInstalledSkills(ws)).filter((i) => i.slug === s.slug);
  if (!selected.length) throw workbenchError("技能安装目录缺失，请从原仓库重新安装");
  return { ...await publishInstalledSkills(s.source.url, selected), output };
});
export function setManagedSkillEnabled(id, enabled) {
  if (typeof enabled !== "boolean") throw workbenchError("请选择技能启用状态");
  return withSkillOperation(async () => { const s = await requireSkill(id); s.enabled = enabled; await s.save(); return { skill: (await listManagedSkills()).skills.find((i) => String(i._id) === String(id)) }; });
}
export const deleteManagedSkill = (id) => withSkillOperation(async () => {
  const s = await requireSkill(id), output = await runSkillsCli(["remove", s.slug, "--yes"], skillWorkspace(s.source.url));
  await Promise.all([s.deleteOne(), SkillAsset.deleteMany({ skillId: id })]);
  return { ok: true, output };
});
export function createSkillToolHandlers({ enabledSkillIds }) {
  const allow = async (id) => {
    if (!enabledSkillIds.map(String).includes(String(id))) throw workbenchError("该技能尚未由管理员启用", 403);
    const s = await requireSkill(id); if (!s.enabled) throw workbenchError("管理员已停用此技能", 403); return s;
  };
  return {
    load_skill: async ({ skillId }) => { const s = await allow(skillId); return { name: s.name, content: s.content, assets: await skillAssets(skillId) }; },
    read_skill_file: async ({ skillId, path: p }) => {
      await allow(skillId);
      const asset = await readSkillAsset(skillId, p), buf = Buffer.from(asset.data), ext = path.extname(p).slice(1).toLowerCase();
      if (["png", "jpg", "jpeg", "webp", "gif"].includes(ext)) { const img = inspectUploadedFile(buf, ext); if (!img || img.category !== "image") throw workbenchError("图片内容与扩展名不匹配"); return { kind: "image", mimeType: img.mimeType, data: buf.toString("base64"), path: p }; }
      if (TEXT_EXT_RE.test(ext)) { if (asset.size > 200000) throw workbenchError("文本附件超过 20 万字节，请使用较小的参考文件"); try { return { kind: "text", path: p, content: new TextDecoder("utf-8", { fatal: true }).decode(buf), executable: false }; } catch { throw workbenchError("文本附件必须使用 UTF-8 编码"); } }
      return { kind: "binary", path: p, size: asset.size, readable: false };
    },
  };
}
