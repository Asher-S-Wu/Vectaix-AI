import { mkdir } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import yauzl from "yauzl";
import yazl from "yazl";

export const assetPath = (v) => { if (typeof v !== "string" || !v || v.length > 500 || v.includes("\\") || v.startsWith("/") || v.split("/").some((p) => !p || p === "." || p === "..") || /[\x00-\x1f:]/.test(v)) throw new Error("压缩包包含非法文件路径"); return v; };

async function walkZip(openZip, { maxBytes, maxEntries }, onEntry) {
  const zip = await new Promise((res, rej) => openZip((e, v) => (e ? rej(e) : res(v)))), out = new Map();
  let total = 0, count = 0;
  return new Promise((resolve, reject) => {
    const fail = (e) => { zip.close(); reject(e); };
    zip.on("error", fail); zip.on("end", () => resolve(out));
    zip.on("entry", (entry) => void (async () => {
      if (++count > maxEntries) throw new Error("压缩包文件数量过多");
      if (entry.fileName.endsWith("/")) { assetPath(entry.fileName.slice(0, -1)); zip.readEntry(); return; }
      const name = assetPath(entry.fileName);
      if (((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000 || out.has(name)) throw new Error("不支持符号链接或重复路径");
      if ((total += entry.uncompressedSize) > maxBytes) throw new Error("压缩包超过大小限制");
      if (out.size >= maxEntries) throw new Error("压缩包过大、文件过多或路径重复");
      const stream = await new Promise((res, rej) => zip.openReadStream(entry, (e, s) => (e ? rej(e) : res(s))));
      out.set(name, await onEntry(name, entry, stream));
      zip.readEntry();
    })().catch(fail));
    zip.readEntry();
  });
}

export const readZip = (buffer, { maxBytes = 100 * 1024 * 1024, maxEntries = 1000 } = {}) => walkZip((cb) => yauzl.fromBuffer(buffer, { lazyEntries: true, validateEntrySizes: true }, cb), { maxBytes, maxEntries }, async (_n, entry, stream) => {
  const chunks = []; let size = 0;
  for await (const c of stream) { if ((size += c.length) > entry.uncompressedSize || size > maxBytes) throw new Error("文件超过大小限制"); chunks.push(c); }
  return Buffer.concat(chunks);
});

export function zipStream(entries) {
  const zip = new yazl.ZipFile();
  for (const e of entries) {
    assetPath(e.name);
    if (e.path) zip.addFile(e.path, e.name);
    else if (e.open) zip.addReadStreamLazy(e.name, (cb) => { Promise.resolve().then(e.open).then((s) => cb(null, s), cb); });
    else zip.addBuffer(e.buffer, e.name);
  }
  zip.end(); return zip.outputStream;
}

export const extractZipFile = (archivePath, directory, { maxBytes = 512 * 1024 * 1024, maxEntries = 100000 } = {}) => walkZip((cb) => yauzl.open(archivePath, { lazyEntries: true, validateEntrySizes: true }, cb), { maxBytes, maxEntries }, async (name, entry, source) => {
  const target = path.join(directory, name); await mkdir(path.dirname(target), { recursive: true });
  let size = 0;
  await pipeline(source, new Transform({ transform(c, _, cb) { (size += c.length) > entry.uncompressedSize ? cb(new Error("备份文件内容大小不符")) : cb(null, c); } }), createWriteStream(target, { flags: "wx", mode: 0o600 }));
  return { path: target, size };
});
