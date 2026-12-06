const startsWith = (b, bytes) => b.length >= bytes.length && bytes.every((v, i) => b[i] === v);
const ascii = (b, s, e) => b.subarray(s, e).toString("ascii");
const isEbml = (b) => startsWith(b, [0x1a, 0x45, 0xdf, 0xa3]), isFtyp = (b) => ascii(b, 4, 8) === "ftyp", isJpeg = (b) => startsWith(b, [0xff, 0xd8, 0xff]);
const isTiff = (b) => [[0x49, 0x49, 0x2a, 0], [0x4d, 0x4d, 0, 0x2a], [0x49, 0x49, 0x2b, 0], [0x4d, 0x4d, 0, 0x2b]].some((s) => startsWith(b, s));

const SPECS = {
  jpg: ["image", "image/jpeg", isJpeg], jpeg: ["image", "image/jpeg", isJpeg],
  png: ["image", "image/png", (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
  gif: ["image", "image/gif", (b) => ["GIF87a", "GIF89a"].includes(ascii(b, 0, 6))],
  webp: ["image", "image/webp", (b) => ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP"],
  bmp: ["image", "image/bmp", (b) => ascii(b, 0, 2) === "BM"], tif: ["image", "image/tiff", isTiff], tiff: ["image", "image/tiff", isTiff],
  mp3: ["audio", "audio/mpeg", (b) => ascii(b, 0, 3) === "ID3" || (b.length >= 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0)],
  wav: ["audio", "audio/wav", (b) => ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WAVE"],
  m4a: ["audio", "audio/mp4", isFtyp], aac: ["audio", "audio/aac", (b) => b.length >= 2 && b[0] === 0xff && (b[1] & 0xf6) === 0xf0],
  ogg: ["audio", "audio/ogg", (b) => ascii(b, 0, 4) === "OggS"], weba: ["audio", "audio/webm", isEbml],
  mp4: ["video", "video/mp4", isFtyp], m4v: ["video", "video/x-m4v", isFtyp], webm: ["video", "video/webm", isEbml],
  mov: ["video", "video/quicktime", (b) => ["ftyp", "moov", "mdat", "free", "wide", "skip"].includes(ascii(b, 4, 8))],
};

export function inspectUploadedFile(input, extension) {
  const spec = SPECS[String(extension || "").trim().toLowerCase()];
  return spec && spec[2](Buffer.isBuffer(input) ? input : Buffer.from(input)) ? { mimeType: spec[1], category: spec[0] } : null;
}
