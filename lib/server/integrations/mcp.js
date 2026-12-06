import crypto from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import UserConnection from "@/models/UserConnection";
import { credentials, saveCredentials } from "./connections.js";
import { assertPublicUrl, publicFetch } from "../security/publicUrl.mjs";

function oauthProvider(connection, { redirectUrl, state, onRedirect } = {}) {
  const s = credentials(connection), save = () => saveCredentials(connection, s), redir = redirectUrl || s.redirectUrl;
  return {
    redirectUrl: redir, state: () => state, clientInformation: () => s.clientInformation, tokens: () => s.tokens,
    clientMetadata: { client_name: "Vectaix AI", redirect_uris: [redir], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: s.clientInformation?.client_secret ? "client_secret_post" : "none" },
    saveClientInformation: async (v) => { s.clientInformation = v; await save(); },
    saveTokens: async (v) => { s.tokens = v; s.tokenExpiresAt = v.expires_in ? Date.now() + v.expires_in * 1000 : null; s.redirectUrl = redir; await save(); },
    redirectToAuthorization: async (url) => { await assertPublicUrl(url, { protocols: ["https:"] }); if (!onRedirect) throw new Error("请在连接设置中重新授权"); await onRedirect(url.toString()); },
    saveCodeVerifier: async (v) => { s.codeVerifier = v; s.redirectUrl = redir; await save(); },
    codeVerifier: () => { if (!s.codeVerifier) throw new Error("授权已失效"); return s.codeVerifier; },
  };
}

export async function beginOAuth(connection, redirectUrl, { sessionId, nonceHash }) {
  await assertPublicUrl(redirectUrl, { protocols: ["https:"] });
  const state = crypto.randomBytes(32).toString("hex"); let authorizationUrl;
  await UserConnection.updateOne({ _id: connection._id, userId: connection.userId }, { $set: { oauthPending: { state, sessionId, nonceHash, expiresAt: new Date(Date.now() + 600_000) } } });
  const result = await auth(oauthProvider(connection, { redirectUrl, state, onRedirect: (u) => { authorizationUrl = u; } }), { serverUrl: new URL(connection.config.url), fetchFn: publicFetch });
  if (result === "AUTHORIZED") await UserConnection.updateOne({ _id: connection._id, userId: connection.userId, "oauthPending.state": state }, { $unset: { oauthPending: 1 } });
  return { state, authorizationUrl, authorized: result === "AUTHORIZED" };
}
export const finishOAuth = (connection, code) => auth(oauthProvider(connection), { serverUrl: new URL(connection.config.url), authorizationCode: code, fetchFn: publicFetch });

export async function connectMcp(connection, { signal } = {}) {
  let s = credentials(connection); const headers = {};
  if (connection.config.authType === "oauth" && s.tokenExpiresAt && s.tokenExpiresAt < Date.now() + 30_000) { await auth(oauthProvider(connection), { serverUrl: new URL(connection.config.url), fetchFn: publicFetch }); s = credentials(connection); }
  if (connection.config.authType === "apiKey") { if (!s.apiKey) throw new Error("请先配置连接密钥"); headers[connection.config.apiKeyHeader] = connection.config.apiKeyHeader === "Authorization" ? `Bearer ${s.apiKey}` : s.apiKey; }
  else if (connection.config.authType === "oauth") { if (!s.tokens?.access_token) throw new Error("请先在连接设置中完成授权"); headers.Authorization = `Bearer ${s.tokens.access_token}`; }
  const client = new Client({ name: "Vectaix AI", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(await assertPublicUrl(connection.config.url, { protocols: ["https:"] }), { requestInit: { headers, signal }, fetch: publicFetch, reconnectionOptions: { maxRetries: 0, maxReconnectionDelay: 0, initialReconnectionDelay: 0, reconnectionDelayGrowFactor: 1 } });
  try { await client.connect(transport); return client; } catch { await transport.close(); throw new Error("连接失败，请检查地址、密钥或重新授权"); }
}

export async function testMcp(connection) {
  const client = await connectMcp(connection);
  try {
    let tools = [], cursor;
    do { const r = await client.listTools(cursor ? { cursor } : {}); tools.push(...r.tools); cursor = r.nextCursor; if (tools.length > 200) throw new Error("单个连接最多支持 200 个工具"); } while (cursor);
    const caps = client.getServerCapabilities(), resources = caps?.resources ? (await client.listResources()).resources : [], prompts = caps?.prompts ? (await client.listPrompts()).prompts : [];
    const enabled = new Set(connection.tools.filter((x) => x.enabled).map((x) => x.name));
    tools = tools.map((t) => ({ ...t, enabled: enabled.has(t.name) }));
    await UserConnection.updateOne({ _id: connection._id, userId: connection.userId }, { $set: { tools, resources, prompts, testedAt: new Date() } });
    return { tools, resources, prompts };
  } finally { await client.close(); }
}
