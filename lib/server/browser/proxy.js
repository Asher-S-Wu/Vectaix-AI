import http from "node:http";
import net from "node:net";
import { assertPublicUrl, publicAddress } from "../security/publicUrl.mjs";

export async function startPublicProxy({ connectPorts = [443, 8443], allowedHostname } = {}) {
  const sockets = new Set(), track = (s) => { sockets.add(s); s.on("close", () => sockets.delete(s)); };
  const resolveTarget = async (raw, opts) => {
    const url = await assertPublicUrl(raw, opts);
    if (allowedHostname && url.hostname !== allowedHostname) throw new Error("连接目标不匹配");
    return { url, address: await publicAddress(url.hostname) };
  };
  const server = http.createServer(async (req, res) => {
    try {
      const { url, address } = await resolveTarget(req.url, { protocols: ["http:"] });
      const { "proxy-authorization": _a, "proxy-connection": _c, ...headers } = req.headers;
      const up = http.request({ host: address.address, port: url.port || 80, path: url.pathname + url.search, method: req.method, headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
      up.setTimeout(30_000, () => up.destroy()); up.on("error", () => res.destroy()); req.pipe(up);
    } catch { res.writeHead(403); res.end("地址不允许访问"); }
  });
  server.on("connection", track);
  server.on("connect", async (req, client, head) => {
    try {
      const { url, address } = await resolveTarget(`https://${req.url}`, { ports: connectPorts });
      const remote = net.connect({ host: address.address, port: Number(url.port) || 443 }, () => { client.write("HTTP/1.1 200 Connection Established\r\n\r\n"); if (head.length) remote.write(head); remote.pipe(client); client.pipe(remote); });
      track(remote); remote.on("error", () => client.destroy()); client.on("error", () => remote.destroy()); client.on("close", () => remote.destroy()); remote.setTimeout(120_000, () => remote.destroy());
    } catch { client.end("HTTP/1.1 403 Forbidden\r\n\r\n"); }
  });
  await new Promise((res, rej) => { server.once("error", rej); server.listen(0, "127.0.0.1", res); });
  return { url: `http://127.0.0.1:${server.address().port}`, close: async () => { for (const s of sockets) s.destroy(); await new Promise((r) => server.close(r)); } };
}
