import crypto from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { probeAudioSource } from "./audioTranscoding";

const MIME_TYPES = { wav: "audio/wav", mp3: "audio/mpeg", m4a: "audio/mp4", ogg: "audio/ogg" };

export async function inspectAudioMetadata(input, extension, { signal } = {}) {
  if (!Buffer.isBuffer(input) || input.length === 0) throw new Error("音频内容为空或无法读取");
  const ext = String(extension || "").trim().toLowerCase().replace(/^\./, "");
  const mimeType = MIME_TYPES[ext];
  if (!mimeType) throw new Error("不支持的音频格式");

  const tempPath = path.join(os.tmpdir(), `vectaix-audio-${crypto.randomUUID()}.${ext}`);
  try {
    await writeFile(tempPath, input);
    const { duration, sampleRate, channels } = await probeAudioSource({ inputPath: tempPath, extension: ext, signal });
    return { mimeType, extension: ext, durationSeconds: duration, sampleRate, channels, bitDepth: null };
  } finally {
    await rm(tempPath, { force: true }).catch(() => {});
  }
}
