import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, readFile, unlink, rmdir } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import ffmpeg from 'ffmpeg-static';
import ffprobe from '@ffprobe-installer/ffprobe';
import { deepseekError } from './api';
const run = promisify(execFile);

export async function normalizeRecording(file, signal) {
  if (!(file instanceof File) || !file.size || file.size > 8 * 1024 * 1024) throw deepseekError('录音大小需在 8 MB 以内', 400);
  const dir = await mkdtemp(path.join(os.tmpdir(), 'vrelay-recording-'));
  const source = path.join(dir, 'source'), output = path.join(dir, 'recording.wav');
  try {
    await writeFile(source, Buffer.from(await file.arrayBuffer()));
    const { stdout } = await run(ffprobe.path, ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', source], { signal, timeout: 30000, maxBuffer: 1024 * 1024, windowsHide: true });
    const info = JSON.parse(stdout);
    if (!info.streams?.some(stream => stream.codec_type === 'audio') || info.streams.some(stream => stream.codec_type === 'video')) throw deepseekError('请使用 2 分钟以内的录音', 400);
    await run(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-xerror', '-i', source, '-map', '0:a:0', '-vn', '-af', 'pan=mono|c0=c0', '-ar', '16000', '-c:a', 'pcm_s16le', '-t', '121', output], { signal, timeout: 30000, windowsHide: true });
    const audio = await readFile(output);
    let duration = 0;
    for (let offset = 12; offset + 8 <= audio.length;) {
      const length = audio.readUInt32LE(offset + 4);
      if (audio.toString('ascii', offset, offset + 4) === 'data') { duration = length / 32000; break; }
      offset += 8 + length + (length % 2);
    }
    if (duration <= 0 || duration > 120) throw deepseekError('请使用 2 分钟以内的录音', 400);
    return new File([audio], 'recording.wav', { type: 'audio/wav' });
  } catch (error) {
    if (error.publicMessage || error.name === 'AbortError') throw error;
    throw deepseekError('无法读取录音，请重新录制', 400);
  } finally {
    await unlink(source).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await unlink(output).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await rmdir(dir);
  }
}
