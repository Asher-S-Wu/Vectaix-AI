import { spawn } from "node:child_process";
import ffmpegPath from "ffmpeg-static";
import ffprobeInstaller from "@ffprobe-installer/ffprobe";

const PROCESS_LIMIT = 2;
const PROBE_TIMEOUT_MS = 20_000;
const PROCESS_OUTPUT_MAX_BYTES = 256 * 1024;
const FORMATS = {
  wav: ["wav"], mp3: ["mp3"], m4a: ["mov", "mp4", "m4a", "3gp", "3g2", "mj2"],
  aac: ["aac"], flac: ["flac"], ogg: ["ogg"], opus: ["ogg"], webm: ["matroska", "webm"],
};
const CODEC_ERRORS = {
  opus: "文件内容与 Opus 格式不匹配",
  aac: "文件内容与 AAC 格式不匹配",
  flac: "文件内容与 FLAC 格式不匹配",
};
const STATIC_COVER_CODECS = new Set(["mjpeg", "png", "bmp", "webp", "tiff", "gif"]);
const processState = (globalThis.__vectaixAudioProcessState ||= { activeCount: 0 });

export const FFPROBE_PATH = ffprobeInstaller.path;

export function mediaProcessError(message, status = 400, code = "AUDIO_PROCESSING_FAILED") {
  return Object.assign(new Error(message), { status, code });
}

function abortError(signal) {
  if (signal?.reason instanceof Error) return signal.reason;
  const error = new Error("音频处理已取消");
  error.name = "AbortError";
  return error;
}

export async function runMediaProcess({
  command,
  args,
  signal,
  timeoutMs = PROBE_TIMEOUT_MS,
  failureMessage,
  unavailableMessage = "音频转码服务尚未正确安装",
  unavailableCode = "AUDIO_PROCESSOR_UNAVAILABLE",
  timeoutMessage = "音频处理超时，请缩短素材后重试",
  timeoutCode = "AUDIO_PROCESSOR_TIMEOUT",
  stdoutMaxBytes = PROCESS_OUTPUT_MAX_BYTES,
  limitConcurrency = true,
}) {
  if (!command) throw mediaProcessError(unavailableMessage, 503, unavailableCode);
  if (limitConcurrency && processState.activeCount >= PROCESS_LIMIT) {
    throw mediaProcessError("当前音频处理任务较多，请稍后再试", 429, "AUDIO_PROCESSOR_BUSY");
  }
  if (signal?.aborted) throw abortError(signal);

  if (limitConcurrency) processState.activeCount += 1;
  try {
    return await new Promise((resolve, reject) => {
      let settled = false;
      let forcedError = null;
      let stdoutSize = 0;
      let stderrSize = 0;
      const stdout = [];
      const stderr = [];
      const child = spawn(command, args, { shell: false, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });

      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        fn(value);
      };
      const failWith = (error) => {
        if (settled || forcedError) return;
        forcedError = error;
        if (!child.killed) child.kill("SIGKILL");
      };
      const onAbort = () => failWith(abortError(signal));
      const timer = setTimeout(() => failWith(mediaProcessError(timeoutMessage, 504, timeoutCode)), timeoutMs);
      timer.unref?.();

      signal?.addEventListener("abort", onAbort, { once: true });
      child.stdout.on("data", (chunk) => {
        if (stdoutSize + chunk.length > stdoutMaxBytes) return failWith(mediaProcessError("音频信息过多，无法处理"));
        stdout.push(chunk);
        stdoutSize += chunk.length;
      });
      child.stderr.on("data", (chunk) => {
        if (stderrSize >= PROCESS_OUTPUT_MAX_BYTES) return;
        const slice = chunk.subarray(0, PROCESS_OUTPUT_MAX_BYTES - stderrSize);
        stderr.push(slice);
        stderrSize += slice.length;
      });
      child.once("error", (cause) => finish(reject, Object.assign(mediaProcessError("音频转码服务暂时不可用", 503, unavailableCode), { cause })));
      child.once("close", (code, closeSignal) => {
        if (forcedError) return finish(reject, forcedError);
        const out = Buffer.concat(stdout).toString("utf8");
        const err = Buffer.concat(stderr).toString("utf8");
        if (code === 0) return finish(resolve, { stdout: out, stderr: err });
        finish(reject, Object.assign(mediaProcessError(failureMessage || err.trim() || "无法处理媒体文件", 400), {
          processCode: code, processSignal: closeSignal, processOutput: err.slice(-4000),
        }));
      });
    });
  } finally {
    if (limitConcurrency) processState.activeCount = Math.max(0, processState.activeCount - 1);
  }
}

export async function probeAudioSource({ inputPath, extension, signal }) {
  const startedAt = Date.now();
  const { stdout } = await runMediaProcess({
    command: FFPROBE_PATH,
    args: ["-v", "error", "-count_packets", "-show_format", "-show_streams", "-print_format", "json", inputPath],
    signal,
    failureMessage: "无法读取音频，请确认文件未损坏",
  });

  let metadata;
  try { metadata = JSON.parse(stdout); }
  catch { throw mediaProcessError("无法读取音频信息，请确认文件未损坏"); }

  const streams = Array.isArray(metadata?.streams) ? metadata.streams : [];
  const audioStream = streams.find((s) => s?.codec_type === "audio");
  const hasVideo = streams.some((s) => {
    if (s?.codec_type !== "video") return false;
    return !(Number(s?.disposition?.attached_pic) === 1
      && STATIC_COVER_CODECS.has(String(s.codec_name || "").toLowerCase())
      && Number(s.nb_read_packets) === 1);
  });
  if (!audioStream) throw mediaProcessError("文件中没有可用的音频轨道");
  if (hasVideo) throw mediaProcessError("这里只支持音频文件，不能上传视频");

  const accepted = FORMATS[extension];
  const detected = new Set(String(metadata?.format?.format_name || "").split(",").map((item) => item.trim()));
  if (!accepted || !accepted.some((item) => detected.has(item))) throw mediaProcessError("文件内容与扩展名不匹配");

  const codec = String(audioStream.codec_name || "").trim().toLowerCase();
  if (CODEC_ERRORS[extension] && codec !== extension) throw mediaProcessError(CODEC_ERRORS[extension]);

  const duration = [audioStream.duration, metadata?.format?.duration].map(Number).find((n) => Number.isFinite(n) && n > 0) || 0;
  if (!duration) throw mediaProcessError("无法读取音频时长，请确认文件未损坏");

  const decodeTimeoutMs = PROBE_TIMEOUT_MS - (Date.now() - startedAt);
  if (decodeTimeoutMs <= 0) throw mediaProcessError("音频处理超时，请缩短素材后重试", 504, "AUDIO_PROCESSOR_TIMEOUT");

  await runMediaProcess({
    command: ffmpegPath,
    args: ["-nostdin", "-hide_banner", "-loglevel", "error", "-xerror", "-i", inputPath, "-map", "0:a:0", "-vn", "-sn", "-dn", "-f", "null", "-"],
    signal,
    timeoutMs: decodeTimeoutMs,
    failureMessage: "音频内容损坏或无法完整解码",
  });

  return {
    duration: Math.round(duration * 1000) / 1000,
    channels: Math.max(1, Number(audioStream.channels) || 1),
    sampleRate: Math.max(1, Number(audioStream.sample_rate) || 1),
    codec,
  };
}
