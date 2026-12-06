import dbConnect from "@/lib/db";
import User from "@/models/User";
import { getAuthPayload } from "./auth.js";

const getAdminEmails = () => [...new Set(String(process.env.ADMIN_EMAILS || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean))];
export const isAdminEmail = (email) => Boolean(email) && getAdminEmails().includes(email.trim().toLowerCase());
export const getUserAccessFlags = (user) => ({ isAdmin: isAdminEmail(user?.email) });
export async function verifyConfiguredAdminAccounts() {
  const emails = getAdminEmails();
  if (!emails.length) return { configured: 0 };
  await dbConnect();
  const accounts = await User.collection.find({ email: { $in: emails, $type: "string", $regex: /\S/ }, password: { $type: "string", $regex: /\S/ }, deletionInProgress: { $ne: true } }, { projection: { email: 1 } }).toArray(), counts = new Map();
  for (const a of accounts) { const e = String(a.email || "").trim().toLowerCase(); counts.set(e, (counts.get(e) || 0) + 1); }
  const missing = emails.filter((e) => !counts.has(e)), duplicated = emails.filter((e) => (counts.get(e) || 0) > 1);
  if (missing.length || duplicated.length) throw Object.assign(new Error(duplicated.length ? `有 ${duplicated.length} 个超级管理员邮箱对应多个账号` : `有 ${missing.length} 个超级管理员邮箱尚未注册`), { name: "AdminConfigurationError", code: duplicated.length ? "ADMIN_ACCOUNT_DUPLICATED" : "ADMIN_ACCOUNT_MISSING" });
  return { configured: accounts.length };
}
export async function getCurrentUserWithAccess(request) {
  const payload = await getAuthPayload(request);
  if (!payload) return null;
  await dbConnect();
  const user = await User.findOne({ _id: payload.userId }).select("email").lean();
  return user ? { userId: user._id.toString(), email: user.email, ...getUserAccessFlags(user) } : null;
}
export const requireAdmin = async (request) => { const p = await getAuthPayload(request); return p && isAdminEmail(p.email) ? p : null; };
