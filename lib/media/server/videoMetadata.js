import { FFPROBE_PATH, mediaProcessError, runMediaProcess } from "./audioTranscoding";

export async function probeVideoDuration(inputPath, { signal } = {}) {
  const { stdout } = await runMediaProcess({
    command: FFPROBE_PATH,
    args: ["-v", "error", "-show_entries", "format=duration", "-of", "json", inputPath],
    signal,
    timeoutMs: 30_000,
    stdoutMaxBytes: 128 * 1024,
    limitConcurrency: false,
    unavailableMessage: "视频检测服务未安装",
    unavailableCode: "VIDEO_PROBE_UNAVAILABLE",
    timeoutMessage: "读取视频时长超时",
    timeoutCode: "VIDEO_PROBE_TIMEOUT",
  });
  let parsed;
  try { parsed = JSON.parse(stdout); }
  catch { throw mediaProcessError("视频时长信息格式错误", 400, "VIDEO_METADATA_INVALID"); }
  const duration = Number(parsed?.format?.duration);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw mediaProcessError("无法读取视频时长", 400, "VIDEO_METADATA_INVALID");
  }
  return Math.round(duration * 1000) / 1000;
}
