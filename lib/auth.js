import crypto from "node:crypto";
import { cookies } from "next/headers";
import dbConnect from "@/lib/db";
import Session from "@/models/Session";
import User from "@/models/User";

const COOKIE_NAME = "token", MAX_AGE = 30 * 24 * 60 * 60, TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");
const blockedError = () => Object.assign(new Error("账号不可用，无法创建登录会话"), { name: "AuthSessionBlockedError", code: "USER_UNAVAILABLE" });
export async function startAuthSession(userId) {
  await dbConnect();
  const filter = { _id: userId, deletionInProgress: { $ne: true } };
  if (!await User.exists(filter)) throw blockedError();
  const token = crypto.randomBytes(32).toString("base64url"), session = await Session.create({ tokenHash: hashToken(token), userId, expiresAt: new Date(Date.now() + MAX_AGE * 1000) });
  if (!await User.exists(filter)) { await Session.deleteOne({ _id: session._id }); throw blockedError(); }
  (await cookies()).set(COOKIE_NAME, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", maxAge: MAX_AGE, path: "/" });
}
export async function getAuthPayload() {
  const token = (await cookies()).get(COOKIE_NAME)?.value;
  if (!token || !TOKEN_RE.test(token)) return null;
  await dbConnect();
  const session = await Session.findOne({ tokenHash: hashToken(token), expiresAt: { $gt: new Date() } }).select("_id userId").lean();
  if (!session) return null;
  const user = await User.findOne({ _id: session.userId, email: { $type: "string" }, password: { $type: "string" }, deletionInProgress: { $ne: true } }).select("_id email").lean();
  if (!user) { await Session.deleteOne({ _id: session._id }); return null; }
  return { userId: user._id.toString(), email: user.email, sessionId: session._id.toString() };
}
export async function endCurrentAuthSession() {
  const jar = await cookies(), token = jar.get(COOKIE_NAME)?.value;
  if (token && TOKEN_RE.test(token)) { await dbConnect(); await Session.deleteOne({ tokenHash: hashToken(token) }); }
  jar.delete(COOKIE_NAME);
}
export const deleteAllAuthSessionsForUser = async (userId) => { await dbConnect(); return (await Session.deleteMany({ userId })).deletedCount || 0; };
export const replaceAuthSessionsForUser = async (userId) => { await deleteAllAuthSessionsForUser(userId); await startAuthSession(userId); };
