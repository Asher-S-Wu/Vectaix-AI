import mongoose from "mongoose";
import UserConnection from "@/models/UserConnection";
import UserSettings from "@/models/UserSettings";
import { encryptSecret, decryptSecret } from "../security/secrets.mjs";
import { assertPublicUrl } from "../security/publicUrl.mjs";
import { requireObjectId, workbenchError } from "../workbench/apiHelpers.js";
import { remotePath } from "./policy.mjs";

export const REMOTE_PROTO = { webdav: "https:", s3: "https:", sftp: "sftp:", smb: "smb:", ftp: "ftp:" };
const secretCtx = (c) => `connection:${c.userId}:${c._id}`;
const checkSecret = (s) => { if (!s || typeof s !== "object" || Array.isArray(s) || JSON.stringify(s).length > 20000) throw workbenchError("凭据无效"); return s; };

export const credentials = (c) => (c.secret ? decryptSecret(c.secret, secretCtx(c)) : {});
export const saveCredentials = async (c, v) => { c.secret = encryptSecret(v, secretCtx(c)); await UserConnection.updateOne({ _id: c._id, userId: c.userId }, { $set: { secret: c.secret } }); };
export const serializeConnection = ({ _id, name, kind, enabled, config, tools, resources, prompts, testedAt }) => ({ id: String(_id), name, kind, enabled, config, tools, resources, prompts, testedAt });
export async function ownedConnection(userId, id, { secrets = false } = {}) {
  let q = UserConnection.findOne({ _id: requireObjectId(id), userId });
  const c = await (secrets ? q.select("+secret +oauthPending") : q).lean();
  if (!c) throw workbenchError("连接不存在", 404);
  return c;
}
export async function createConnection(userId, body) {
  if (typeof body.name !== "string" || !body.name.trim() || body.name.length > 80) throw workbenchError("请输入 80 字以内的名称");
  if (!["mcp", ...Object.keys(REMOTE_PROTO)].includes(body.kind)) throw workbenchError("连接类型无效");
  const input = body.config || {};
  if (body.kind === "mcp" && !["none", "apiKey", "oauth"].includes(input.authType)) throw workbenchError("认证方式无效");
  const config = body.kind === "mcp"
    ? { url: (await assertPublicUrl(input.url, { protocols: ["https:"] })).toString(), authType: input.authType, apiKeyHeader: input.apiKeyHeader === "X-API-Key" ? "X-API-Key" : "Authorization" }
    : { url: (await assertPublicUrl(input.url, { protocols: [REMOTE_PROTO[body.kind]] })).toString(), root: remotePath(input.root || ""), region: String(input.region || "").slice(0, 80) };
  const c = { _id: new mongoose.Types.ObjectId(), userId, name: body.name.trim(), kind: body.kind, config, enabled: true };
  return UserConnection.create({ ...c, secret: encryptSecret(checkSecret(body.credentials || {}), secretCtx(c)) });
}
export async function updateConnection(userId, id, body) {
  const c = await ownedConnection(userId, id), update = {};
  if ("name" in body) { if (typeof body.name !== "string" || !body.name.trim() || body.name.length > 80) throw workbenchError("连接名称无效"); update.name = body.name.trim(); }
  if ("enabled" in body) { if (typeof body.enabled !== "boolean") throw workbenchError("开关值无效"); update.enabled = body.enabled; }
  if ("tools" in body) {
    if (!Array.isArray(body.tools) || body.tools.some((x) => typeof x.name !== "string" || typeof x.enabled !== "boolean" || !c.tools.some((t) => t.name === x.name))) throw workbenchError("工具选择无效");
    update.tools = c.tools.map((t) => ({ ...t, enabled: body.tools.find((x) => x.name === t.name)?.enabled ?? t.enabled }));
  }
  if ("credentials" in body) update.secret = encryptSecret(checkSecret(body.credentials), secretCtx(c));
  return UserConnection.findOneAndUpdate({ _id: id, userId }, { $set: update }, { new: true }).lean();
}
export const assertExternalToolsEnabled = async (userId) => { if ((await UserSettings.findOne({ userId }).lean())?.permissions?.externalTools !== true) throw workbenchError("请先开启外部工具权限", 403); };
