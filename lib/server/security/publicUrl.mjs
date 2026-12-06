import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { Agent, fetch as undiciFetch } from "undici";

const parseIpv4 = (addr) => { const o = addr.split(".").map(Number); return o.length === 4 && o.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? o : null; };
function isNonPublicIpv4(addr) {
  const o = parseIpv4(addr); if (!o) return true;
  const [a, b, c] = o;
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113);
}
function isNonPublicIpv6(addr) {
  let s = addr.toLowerCase().split("%")[0];
  if (s.includes(".")) { const i = s.lastIndexOf(":"), v4 = parseIpv4(s.slice(i + 1)); if (!v4) return true; s = `${s.slice(0, i)}:${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`; }
  const halves = s.split("::"); if (halves.length > 2) return true;
  const left = halves[0] ? halves[0].split(":") : [], right = halves[1] ? halves[1].split(":") : [], missing = 8 - left.length - right.length;
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) return true;
  const g = [...left, ...Array(missing).fill("0"), ...right].map((p) => Number.parseInt(p, 16));
  if (g.length !== 8 || g.some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff)) return true;
  const [a, b, c] = g;
  if (g.slice(0, 5).every((n) => n === 0) && g[5] === 0xffff) return isNonPublicIpv4(`${g[6] >> 8}.${g[6] & 0xff}.${g[7] >> 8}.${g[7] & 0xff}`);
  return a < 0x2000 || a > 0x3fff || a === 0x2002 || (a === 0x3fff && (b & 0xf000) === 0) || (a === 0x2001 && (b === 0 || (b === 2 && c === 0) || (b & 0xfff0) === 0x0010 || (b & 0xfff0) === 0x0020 || b === 0x0db8));
}
export const isBlockedAddress = (addr) => { const v = isIP(addr); return v === 4 ? isNonPublicIpv4(addr) : v === 6 ? isNonPublicIpv6(addr) : true; };
export async function assertPublicUrl(value, { protocols = ["https:", "http:"], ports } = {}) {
  const url = new URL(String(value));
  if (!protocols.includes(url.protocol) || url.username || url.password || (ports && url.port && !ports.map(String).includes(url.port))) throw new Error("连接地址或端口不受支持");
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host || host === "localhost" || /\.(localhost|internal|local)$/.test(host)) throw new Error("不能访问本机或内部网络");
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true, verbatim: true });
  if (!addresses.length || addresses.some((i) => isBlockedAddress(i.address))) throw new Error("连接地址必须解析到公开网络");
  return url;
}
export async function publicAddress(hostname) {
  const results = await lookup(hostname.replace(/^\[|\]$/g, ""), { all: true });
  if (!results.length || results.some((x) => isBlockedAddress(x.address))) throw new Error("不能访问内部网络");
  return results[0];
}
const dispatcher = new Agent({ connect: { lookup(h, o, cb) { publicAddress(h).then((r) => cb(null, o.all ? [r] : r.address, r.family), cb); } } });
export async function publicFetch(input, init = {}) {
  const url = await assertPublicUrl(input instanceof Request ? input.url : String(input));
  const res = await undiciFetch(url, { ...init, redirect: "manual", dispatcher, signal: init.signal || AbortSignal.timeout(30_000) });
  if (res.status >= 300 && res.status < 400) { await res.body?.cancel(); throw new Error("连接端点发生重定向，请使用最终地址"); }
  return res;
}
