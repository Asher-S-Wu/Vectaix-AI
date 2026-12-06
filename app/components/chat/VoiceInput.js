'use client';
import { useEffect, useRef, useState } from 'react';
import { Mic, Square, Loader2, X } from 'lucide-react';
import { useI18n } from '@/lib/client/i18n';
import { apiRequest } from '@/lib/client/apiClient';

export default function VoiceInput({ disabled, onText, onBusyChange, onError }) {
  const { t } = useI18n();
  const [state, setState] = useState('idle'), [seconds, setSeconds] = useState(0);
  const recorder = useRef(null), stream = useRef(null), request = useRef(null), timer = useRef(null), active = useRef(true), canceled = useRef(false), lock = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; canceled.current = true; clearInterval(timer.current); request.current?.abort(); if (recorder.current?.state === 'recording') recorder.current.stop(); stream.current?.getTracks().forEach(track => track.stop()); };
  }, []);
  const finish = () => { clearInterval(timer.current); stream.current?.getTracks().forEach(track => track.stop()); recorder.current = null; stream.current = null; lock.current = false; if (active.current) { setState('idle'); onBusyChange(false); } };
  const stop = () => { if (recorder.current?.state === 'recording') recorder.current.stop(); };
  async function start() {
    if (disabled || lock.current) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') { onError(t('当前浏览器无法录音，请使用支持录音的浏览器并通过 HTTPS 访问', 'Recording requires a supported browser and HTTPS.')); return; }
    lock.current = true; canceled.current = false; setState('starting'); onBusyChange(true); onError('');
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!active.current || canceled.current) { media.getTracks().forEach(track => track.stop()); return; }
      stream.current = media;
      const recording = new MediaRecorder(media); recorder.current = recording;
      const chunks = []; let size = 0;
      recording.ondataavailable = event => { if (event.data.size) { chunks.push(event.data); size += event.data.size; if (size > 8 * 1024 * 1024) { canceled.current = true; stop(); onError(t('录音超过 8 MB，请缩短后重新录制', 'Recording exceeds 8 MB. Please record a shorter message.')); } } };
      recording.onerror = () => { canceled.current = true; onError(t('录音失败，请检查麦克风权限', 'Recording failed. Check microphone access.')); finish(); };
      recording.onstop = async () => {
        clearInterval(timer.current); media.getTracks().forEach(track => track.stop());
        if (!active.current || canceled.current) { finish(); return; }
        setState('transcribing');
        const controller = new AbortController(); request.current = controller;
        try {
          const form = new FormData(); form.set('file', new File(chunks, 'recording', { type: recording.mimeType }));
          const result = await apiRequest('/api/voice/transcribe', { method: 'POST', body: form, signal: controller.signal });
          if (active.current && !controller.signal.aborted) onText(result.text);
        } catch (error) { if (active.current && error.name !== 'AbortError') onError(error.message); }
        finally { request.current = null; finish(); }
      };
      recording.start(1000); setSeconds(0); setState('recording');
      const started = Date.now();
      timer.current = setInterval(() => { const elapsed = Math.floor((Date.now() - started) / 1000); setSeconds(elapsed); if (elapsed >= 119) stop(); }, 250);
    } catch (error) { if (active.current) onError(error.name === 'NotAllowedError' ? t('请允许使用麦克风后再录音', 'Allow microphone access to record.') : t('无法开始录音，请检查麦克风', 'Could not start recording. Check your microphone.')); finish(); }
  }
  const recording = state === 'recording';
  return (
    <div className="flex shrink-0 items-center gap-1">
      <button
        type="button" disabled={disabled || ["starting", "transcribing"].includes(state)} onClick={recording ? stop : start}
        aria-label={recording ? t("结束录音并识别", "Finish recording and transcribe") : t("语音输入", "Voice input")}
        title={recording ? `${seconds}s` : t("语音输入，最长 2 分钟", "Voice input, up to 2 minutes")}
        className={`icon-button h-9 w-9 rounded-full disabled:opacity-40 disabled:active:scale-100 ${recording ? "text-red-600 shadow-[inset_0_0_0_1.5px_currentColor] hover:!text-red-600" : "hover:!text-primary"}`}
      >
        {["starting", "transcribing"].includes(state) ? <Loader2 size={18} className="animate-spin" /> : recording ? <Square size={17} /> : <Mic size={19} />}
      </button>
      {recording && <>
        <span role="status" className="text-xs tabular-nums text-red-600">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span>
        <button type="button" onClick={() => { canceled.current = true; stop(); }} aria-label={t("取消录音", "Cancel recording")} className="rounded-full p-1 text-zinc-500"><X size={14} /></button>
      </>}
      {state === "transcribing" && <span role="status" className="sr-only">{t("正在识别录音…", "Transcribing recording…")}</span>}
    </div>
  );
}
