import Passkey from "@/models/Passkey";
import AuthChallenge from "@/models/AuthChallenge";
import User from "@/models/User";
import { requireObjectId, workbenchError } from "@/lib/server/workbench/apiHelpers";

const webauthn = () => import("@simplewebauthn/server");
function relyingParty() {
  if (!process.env.PUBLIC_APP_URL) throw workbenchError("网站地址尚未配置，无法使用通行密钥", 503);
  const url = new URL(process.env.PUBLIC_APP_URL);
  if (url.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && url.hostname === "localhost")) throw new Error("通行密钥需要 HTTPS 网站地址");
  return { rpID: url.hostname, origin: url.origin, rpName: "Vectaix AI" };
}
export async function consumeChallenge(id, purpose, auth) {
  const query = { _id: requireObjectId(id), purpose, expiresAt: { $gt: new Date() } };
  if (purpose === "registration") { if (!auth?.userId || !auth?.sessionId) throw workbenchError("请重新登录", 401); Object.assign(query, { userId: auth.userId, sessionId: auth.sessionId }); }
  const c = await AuthChallenge.findOneAndDelete(query).lean();
  if (!c) throw workbenchError("验证已过期或已经使用，请重新开始");
  return c;
}
export async function registrationOptions(auth, name) {
  const user = await User.findOne({ _id: auth.userId, deletionInProgress: { $ne: true } }).lean();
  if (!user) throw workbenchError("账号不可用", 401);
  const [keys, { generateRegistrationOptions }] = await Promise.all([Passkey.find({ userId: auth.userId }).lean(), webauthn()]), { rpID, rpName } = relyingParty();
  const options = await generateRegistrationOptions({ rpID, rpName, userName: user.email, userID: Buffer.from(String(user._id)), attestationType: "none", excludeCredentials: keys.map((k) => ({ id: k.credentialId, transports: k.transports })), authenticatorSelection: { residentKey: "required", userVerification: "required" } });
  const item = await AuthChallenge.create({ userId: auth.userId, sessionId: auth.sessionId, purpose: "registration", name: typeof name === "string" && name.trim() ? name.trim().slice(0, 100) : "我的通行密钥", challenge: options.challenge, expiresAt: new Date(Date.now() + 300_000) });
  return { options, challengeId: String(item._id) };
}
export async function registerPasskey(auth, challengeId, response) {
  const challenge = await consumeChallenge(challengeId, "registration", auth), { origin, rpID } = relyingParty();
  const verified = await (await webauthn()).verifyRegistrationResponse({ response, expectedChallenge: challenge.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true });
  if (!verified.verified || !verified.registrationInfo) throw workbenchError("通行密钥验证失败");
  const { credential: c } = verified.registrationInfo;
  await Passkey.create({ userId: auth.userId, credentialId: c.id, publicKey: Buffer.from(c.publicKey), counter: c.counter, transports: c.transports, name: challenge.name });
}
export async function authenticationOptions() {
  const options = await (await webauthn()).generateAuthenticationOptions({ rpID: relyingParty().rpID, userVerification: "required" });
  return { options, challengeId: String((await AuthChallenge.create({ purpose: "authentication", challenge: options.challenge, expiresAt: new Date(Date.now() + 300_000) }))._id) };
}
export async function authenticatePasskey(challengeId, response) {
  const challenge = await consumeChallenge(challengeId, "authentication"), key = await Passkey.findOne({ credentialId: response?.id }).select("+publicKey");
  if (!key) throw workbenchError("通行密钥未注册", 401);
  const { origin, rpID } = relyingParty(), verified = await (await webauthn()).verifyAuthenticationResponse({ response, expectedChallenge: challenge.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true, credential: { id: key.credentialId, publicKey: new Uint8Array(key.publicKey), counter: key.counter, transports: key.transports } });
  if (!verified.verified) throw workbenchError("通行密钥验证失败", 401);
  if (!(await Passkey.updateOne({ _id: key._id, counter: key.counter }, { $set: { counter: verified.authenticationInfo.newCounter, lastUsedAt: new Date() } })).matchedCount) throw workbenchError("通行密钥状态已变化，请重新验证", 409);
  const user = await User.findOne({ _id: key.userId, deletionInProgress: { $ne: true } }).lean();
  if (!user) throw workbenchError("账号不可用", 401);
  return user;
}
