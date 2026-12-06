"use client";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AudioLines, CircleAlert, Loader2, Mic2, Play, RefreshCw } from "lucide-react";
import { useI18n } from "@/lib/client/i18n";
import ConfirmModal from "../modals/ConfirmModal";
import { ApplyGlobalMediaButton, MediaServiceNotice, MediaWorkspaceHeading } from "./MediaShell";
import { AUDIO_PROVIDERS, AUDIO_PROVIDER_IDS, inputClass } from "./audioProviders";
import { readLocalSetting, writeLocalSetting } from "@/lib/client/localSettings";
import { playRequestedAudioOnce } from "@/lib/media/client/audioAutoPlay.mjs";
import { createAudioClient } from "@/lib/media/client/audio";

const PROVIDER_KEY = "vrelay_ui_audioProvider_v1";
const subscribeNothing = () => () => {};
const btnCls = "inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-sm text-zinc-700 transition-colors hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700";
const cardCls = "rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-700 sm:p-6";

function ErrorAlert({ message, className = "" }) {
  const { localizeMessage } = useI18n();
  if (!message) return null;
  return <div className={`flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-600 dark:text-red-300 ${className}`} role="alert"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0" /><span>{localizeMessage(message)}</span></div>;
}

function AudioProviderWorkspace({ provider, onBusyChange, canManageDefaults = false, serviceEnabled = true }) {
  const { t, formatDate, formatNumber } = useI18n();
  const config = AUDIO_PROVIDERS[provider], api = useMemo(() => createAudioClient(provider), [provider]);
  const voiceKey = `vrelay_ui_${provider}AudioVoice_v1`, historyTitleId = useId(), { Options, CloneOptions } = config;
  const [tab, setTab] = useState("synthesis"), [text, setText] = useState(""), [options, setOptions] = useState(config.defaults);
  const [voice, setVoice] = useState({ id: "", name: "", query: "", list: [], loading: true, error: "" });
  const [hist, setHist] = useState({ items: [], loading: true, cursor: null, more: false, error: "" });
  const [cloneForm, setCloneForm] = useState({ name: "", sample: null, consent: false, options: config.cloneDefaults, error: "", created: "" });
  const [error, setError] = useState(""), [operation, setOperation] = useState(""), [defaultsSaving, setDefaultsSaving] = useState(false);
  const [preview, setPreview] = useState(null), [deleteTarget, setDeleteTarget] = useState(null), [histRev, setHistRev] = useState(0);
  const workspaceRef = useRef(null), pendingAutoPlay = useRef(""), pendingPreviewAutoPlay = useRef(""), historyReq = useRef(0), opLock = useRef(false);
  const busy = Boolean(operation) || defaultsSaving;
  useEffect(() => { onBusyChange?.(busy); return () => onBusyChange?.(false); }, [busy, onBusyChange]);
  const isReady = (v) => config.readyStatuses.includes(v.status);
  const search = voice.query.trim().toLocaleLowerCase();
  const filteredVoices = voice.list.filter((v) => `${v.displayName} ${v.description || ""}`.toLocaleLowerCase().includes(search));
  const parameters = { provider, model: config.model, voiceId: voice.id, ...options };
  const loadMoreHistory = async () => {
    const req = ++historyReq.current;
    setHist((h) => ({ ...h, more: true, error: "" }));
    try {
      const d = await api.listGenerations({ cursor: hist.cursor });
      if (req === historyReq.current) setHist((h) => ({ ...h, items: [...h.items, ...d.generations], cursor: d.nextCursor, more: false }));
    } catch (e) { if (req === historyReq.current) setHist((h) => ({ ...h, error: e.message, more: false })); }
  };
  useEffect(() => {
    let active = true;
    const req = ++historyReq.current;
    api.listGenerations()
      .then((d) => { if (active && req === historyReq.current) setHist((h) => ({ ...h, items: d.generations, cursor: d.nextCursor, loading: false, more: false })); })
      .catch((e) => { if (active && req === historyReq.current) setHist((h) => ({ ...h, error: e.message, loading: false, more: false })); });
    return () => { active = false; };
  }, [api, histRev]);
  useEffect(() => {
    const c = new AbortController();
    api.listVoices({ signal: c.signal }).then((d) => {
      if (c.signal.aborted) return;
      const saved = readLocalSetting(voiceKey), restored = d.voices.find((v) => v.voiceId === saved && config.readyStatuses.includes(v.status));
      if (saved && !restored) writeLocalSetting(voiceKey, null);
      setVoice((v) => ({ ...v, list: d.voices, loading: false, ...(restored ? { id: restored.voiceId, name: restored.displayName } : {}) }));
    }).catch((e) => { if (e.name !== "AbortError") setVoice((v) => ({ ...v, error: e.message, loading: false })); });
    return () => c.abort();
  }, [api, voiceKey, config]);
  useEffect(() => () => { if (preview?.url) URL.revokeObjectURL(preview.url); }, [preview]);
  useEffect(() => {
    const el = workspaceRef.current;
    const pauseOthers = (e) => { if (e.target instanceof HTMLAudioElement) el.querySelectorAll("audio").forEach((a) => { if (a !== e.target && !a.paused) a.pause(); }); };
    el.addEventListener("play", pauseOthers, true);
    return () => el.removeEventListener("play", pauseOthers, true);
  }, []);
  const run = async (name, fn) => {
    if (opLock.current || defaultsSaving) return;
    opLock.current = true; setOperation(name); setError("");
    if (name === "clone") setCloneForm((f) => ({ ...f, error: "", created: "" }));
    try { await fn(); } catch (e) { if (name === "clone") setCloneForm((f) => ({ ...f, error: e.message })); else setError(e.message); }
    finally { opLock.current = false; setOperation(""); }
  };
  const selectVoice = (v) => { setVoice((cur) => ({ ...cur, id: v.voiceId, name: v.displayName })); writeLocalSetting(voiceKey, v.voiceId); };
  const clearVoice = () => { setVoice((cur) => ({ ...cur, id: "", name: "" })); writeLocalSetting(voiceKey, null); };
  const markTrained = (match) => setVoice((cur) => ({ ...cur, list: cur.list.map((v) => (match(v) && v.status === "pending_activation" ? { ...v, status: "trained" } : v)) }));
  const generate = (e) => {
    e.preventDefault();
    void run("generate", async () => {
      const { provider: _p, ...body } = parameters;
      const d = await api.createGeneration({ ...body, text: text.trim() });
      historyReq.current += 1; pendingAutoPlay.current = d.generation.id;
      setHist((h) => ({ ...h, loading: false, items: [d.generation, ...h.items.filter((x) => x.id !== d.generation.id)] }));
      markTrained((v) => v.voiceId === d.generation.voiceId);
    });
  };
  const clone = (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    void run("clone", async () => {
      const data = new FormData();
      data.set("displayName", cloneForm.name.trim()); data.set("sample", cloneForm.sample); data.set("consentConfirmed", String(cloneForm.consent));
      for (const [k, v] of Object.entries(cloneForm.options)) data.set(k, String(v));
      const res = await api.createVoice(data);
      setVoice((cur) => ({ ...cur, list: [res.voice, ...cur.list] }));
      setCloneForm({ name: "", sample: null, consent: false, options: config.cloneDefaults, error: "", created: res.voice.displayName });
      form.reset();
    });
  };
  const remove = () => {
    const target = deleteTarget; setDeleteTarget(null);
    void run("delete", async () => {
      if (target.type === "voice") {
        await api.deleteVoice(target.item.profileId);
        setVoice((cur) => ({ ...cur, list: cur.list.filter((x) => x.profileId !== target.item.profileId) }));
        if (voice.id === target.item.voiceId) clearVoice();
      } else {
        await api.deleteGeneration(target.item.id);
        historyReq.current += 1;
        setHist((h) => ({ ...h, loading: false, items: h.items.filter((x) => x.id !== target.item.id) }));
      }
    });
  };
  const audioRef = useCallback((el) => { if (el) playRequestedAudioOnce({ requestId: el.dataset.generationId, pendingRequestIdRef: pendingAutoPlay, audioElement: el }); }, []);
  const previewRef = useCallback((el) => { if (el) playRequestedAudioOnce({ requestId: el.getAttribute("src"), pendingRequestIdRef: pendingPreviewAutoPlay, audioElement: el }); }, []);
  const handleTabKeyDown = (e) => {
    if (busy || voice.loading || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    const els = [...e.currentTarget.querySelectorAll('[role="tab"]')], idx = els.indexOf(e.target.closest('[role="tab"]'));
    if (idx < 0) return;
    e.preventDefault();
    const next = els[e.key === "Home" ? 0 : e.key === "End" ? els.length - 1 : e.key === "ArrowLeft" ? (idx - 1 + els.length) % els.length : (idx + 1) % els.length];
    setTab(next.dataset.tabId); next.focus();
  };
  const previewVoice = (v) => run("preview", async () => {
    const url = await api.previewVoice(v.voiceId);
    pendingPreviewAutoPlay.current = url; setPreview({ voiceId: v.voiceId, url }); markTrained((x) => x.profileId === v.profileId);
  });
  const refreshVoice = (v) => run("refresh", async () => {
    const res = await api.refreshVoice(v.profileId);
    setVoice((cur) => ({ ...cur, list: cur.list.map((x) => (x.profileId === v.profileId ? res.voice : x)) }));
    if (voice.id === v.voiceId && !isReady(res.voice)) clearVoice();
  });
  const voiceCard = (v) => {
    const ready = isReady(v);
    return (
      <div key={v.profileId} className={`rounded-xl border p-3 transition-colors ${voice.id === v.voiceId ? "border-primary bg-primary/5" : "border-zinc-200 dark:border-zinc-700"}`}>
        <button type="button" disabled={busy || !ready} aria-pressed={voice.id === v.voiceId} onClick={() => selectVoice(v)} className="w-full rounded-lg text-left disabled:cursor-not-allowed disabled:opacity-50">
          <span className="block truncate text-sm font-medium">{v.displayName}</span>
          <span className="mt-1 block line-clamp-2 text-xs text-zinc-500">{v.description || config.statusLabel(v, { t, formatDate })}</span>
          {v.shared && <span className="mt-1 block text-xs text-primary">{t("管理员共享音色", "Voice shared by the administrator")}</span>}
        </button>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={btnCls} disabled={busy || !ready || !serviceEnabled} aria-label={t("试听 {name}", "Preview {name}", { name: v.displayName })} onClick={() => void previewVoice(v)}>
            {operation === "preview" ? <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" /> : <Play className="h-3.5 w-3.5" />}{t("试听", "Preview")}
          </button>
          {!v.builtin && !v.shared && <>
            <button type="button" disabled={busy} className={btnCls} onClick={() => void refreshVoice(v)}>{t("刷新状态", "Refresh status")}</button>
            <button type="button" disabled={busy} className={`${btnCls} hover:text-red-600`} onClick={() => setDeleteTarget({ type: "voice", item: v })}>{t("删除音色", "Delete voice")}</button>
          </>}
        </div>
        {preview?.voiceId === v.voiceId && <audio key={preview.url} ref={previewRef} src={preview.url} controls className="mt-3 h-10 w-full" aria-label={t("音色试听", "Voice preview")} />}
      </div>
    );
  };
  const ownVoices = voice.list.filter((v) => !v.builtin && !v.shared);
  return (
    <div ref={workspaceRef} className="space-y-5">
      <div className="relative grid grid-cols-2 gap-2 rounded-2xl border border-zinc-200 p-1 dark:border-zinc-700" role="tablist" aria-label={t("配音功能", "Audio tools")} onKeyDown={handleTabKeyDown}>
        {[["synthesis", t("文字配音", "Text to speech"), AudioLines], ["voices", t("声音复刻", "Voice cloning"), Mic2]].map(([id, label, Icon]) => (
          <button
            key={id} id={`${provider}-audio-tab-${id}`} type="button" role="tab" disabled={busy || voice.loading}
            aria-controls={tab === id ? `${provider}-audio-panel-${id}` : undefined} aria-selected={tab === id} data-tab-id={id} tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)}
            className={`relative flex h-11 items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${tab === id ? "selection-surface text-zinc-800" : "text-zinc-500 hover:text-zinc-700"}`}
          ><Icon className="h-4 w-4" />{label}</button>
        ))}
      </div>
      <ErrorAlert message={error} />
      <section id={`${provider}-audio-panel-${tab}`} role="tabpanel" aria-labelledby={`${provider}-audio-tab-${tab}`}>
        {tab === "synthesis" ? (
          <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(300px,0.75fr)]">
            <form onSubmit={generate} className={`${cardCls} min-w-0 space-y-5`}>
              <h2 className="font-semibold">{t("配音文本", "Speech text")}</h2>
              <label htmlFor={`${provider}-text`} className="sr-only">{t("配音文本", "Speech text")}</label>
              <textarea id={`${provider}-text`} value={text} onChange={(e) => setText(e.target.value)} maxLength={config.maxTextLength} required rows={9} disabled={busy} placeholder={t("输入想说的话，例如：你好，欢迎来到今天的故事。", "Enter your text, for example: Hello, and welcome to today’s story.")} className={`${inputClass} resize-y leading-7`} />
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500"><span>{config.textHint(t)}</span><span>{formatNumber(text.length)} / {formatNumber(config.maxTextLength)}</span></div>
              <p className="text-sm">{t("当前音色：", "Selected voice: ")}<strong>{voice.name || t("请从声音库选择", "Choose a voice from the library")}</strong></p>
              <Options value={options} disabled={busy} onChange={(c) => setOptions((cur) => ({ ...cur, ...c }))} />
              <button type="submit" disabled={!serviceEnabled || busy || !text.trim() || !voice.id} className="btn-primary flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50">{operation === "generate" ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : <AudioLines className="h-4 w-4" />}{operation === "generate" ? t("正在生成", "Generating") : t("生成语音", "Generate speech")}</button>
              {canManageDefaults && <ApplyGlobalMediaButton section={config.settingsSection} audioProvider={provider} value={parameters} disabled={busy || !voice.id} onBusyChange={setDefaultsSaving} />}
            </form>
            <section aria-label={t("声音库", "Voice library")} className="min-w-0 space-y-4 rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-700">
              <h2 className="font-semibold">{t("声音库", "Voice library")}</h2>
              <div><label htmlFor={`${provider}-voice-search`} className="sr-only">{t("搜索音色", "Search voices")}</label><input id={`${provider}-voice-search`} type="search" value={voice.query} onChange={(e) => setVoice((cur) => ({ ...cur, query: e.target.value }))} placeholder={t("搜索音色名称或描述", "Search voice names or descriptions")} className={inputClass} disabled={busy || voice.loading} /></div>
              <ErrorAlert message={voice.error} />
              {voice.loading ? <p role="status" className="text-sm text-zinc-500">{t("正在读取音色…", "Loading voices…")}</p> : (
                <div className="fade-scrollbar max-h-[540px] space-y-3 overflow-y-auto">
                  {filteredVoices.map(voiceCard)}
                  {!voice.error && (!voice.list.length ? <div className="space-y-3 text-sm text-zinc-500"><p>{t("先复刻一个声音，即可在这里选择并生成配音。", "Clone a voice first, then select it here to generate speech.")}</p><button type="button" className={btnCls} disabled={busy} onClick={() => setTab("voices")}>{t("复刻声音", "Clone a voice")}</button></div> : !filteredVoices.length && <p className="text-sm text-zinc-500">{t("没有找到匹配的声音。", "No matching voices found.")}</p>)}
                </div>
              )}
            </section>
          </div>
        ) : (
          <div className="space-y-5">
            <form onSubmit={clone} aria-busy={operation === "clone"} className={`${cardCls} space-y-4`}>
              <h2 className="font-semibold">{t("复刻音色", "Clone a voice")}</h2>
              <p className="text-sm text-zinc-500">{config.cloneHint(t)}</p>
              <div><label htmlFor={`${provider}-voice-name`} className="mb-2 block text-sm">{t("音色名称", "Voice name")}</label><input id={`${provider}-voice-name`} required maxLength={60} value={cloneForm.name} onChange={(e) => setCloneForm((f) => ({ ...f, name: e.target.value }))} disabled={busy} className={inputClass} /></div>
              <div><label htmlFor={`${provider}-sample`} className="mb-2 block text-sm">{t("声音样本", "Voice sample")}</label><input id={`${provider}-sample`} type="file" required accept=".wav,.mp3,.m4a,audio/wav,audio/mpeg,audio/mp4" disabled={busy} className={inputClass} onChange={(e) => setCloneForm((f) => ({ ...f, sample: e.target.files[0] || null }))} /></div>
              {CloneOptions && <CloneOptions value={cloneForm.options} disabled={busy} onChange={(c) => setCloneForm((f) => ({ ...f, options: { ...f.options, ...c } }))} />}
              <label className="flex cursor-pointer items-start gap-2 text-sm"><input type="checkbox" checked={cloneForm.consent} onChange={(e) => setCloneForm((f) => ({ ...f, consent: e.target.checked }))} disabled={busy} required className="mt-0.5 h-4 w-4 shrink-0 accent-primary" />{t("我拥有这段录音的使用权，并已获得声音本人的授权。", "I have the right to use this recording and the speaker’s permission.")}</label>
              <button type="submit" disabled={!serviceEnabled || busy || !cloneForm.sample || !cloneForm.consent || !cloneForm.name.trim()} className="btn-primary inline-flex items-center gap-2 rounded-xl px-5 py-3 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50">{operation === "clone" && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />}{operation === "clone" ? t("正在创建…", "Creating…") : t("创建音色", "Create voice")}</button>
              {operation === "clone" && <p role="status" className="text-sm text-zinc-500">{t("正在上传样本并复刻声音，请保持此页面打开。完成后，新音色会显示在下方。", "Uploading the sample and cloning your voice. Keep this page open; your new voice will appear below when it is ready.")}</p>}
              <ErrorAlert message={cloneForm.error} />
              {cloneForm.created && <p role="status" className="text-sm text-primary">{t("音色“{name}”已创建，可在下方试听，或切换到“文字配音”使用。", "Voice “{name}” was created. Preview it below or switch to Text to speech to use it.", { name: cloneForm.created })}</p>}
            </form>
            <ErrorAlert message={voice.error} />
            {ownVoices.length ? <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{ownVoices.map(voiceCard)}</div> : !voice.loading && <p className="text-sm text-zinc-500">{t("还没有复刻的音色。上传录音后会显示在这里。", "No cloned voices yet. Upload a recording to add one.")}</p>}
          </div>
        )}
      </section>
      {operation === "generate" && (
        <section className="flex items-center gap-3 rounded-2xl border border-primary/30 bg-primary/5 p-5" role="status">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" /></span>
          <div><h3 className="text-sm font-semibold">{t("正在合成并保存音频", "Generating and saving audio")}</h3><p className="mt-1 text-xs text-zinc-500">{t("长文本需要更多时间，请保持页面打开。", "Longer text takes more time. Keep this page open.")}</p></div>
        </section>
      )}
      <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:border-zinc-700" aria-labelledby={historyTitleId}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 id={historyTitleId} className="flex items-center gap-2 text-base font-semibold">{t("语音记录", "Audio history")}{!hist.loading && hist.items.length > 0 && <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium tabular-nums text-zinc-500">{formatNumber(hist.items.length)}</span>}</h2>
            <p className="mt-1 text-sm text-zinc-500">{t("记录保存在你的账号下，可播放、下载或删除。", "Recordings stay in your account. Play, download, or delete them here.")}</p>
          </div>
          <button type="button" onClick={() => { setHist((h) => ({ ...h, loading: true, error: "" })); setHistRev((v) => v + 1); }} disabled={hist.loading} className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl border border-zinc-200 px-3 text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700"><RefreshCw className={`h-4 w-4 ${hist.loading ? "animate-spin motion-reduce:animate-none" : ""}`} /> {t("刷新", "Refresh")}</button>
        </div>
        <div className="p-3 sm:p-4">
          <ErrorAlert message={hist.error} className="mb-3" />
          {hist.loading ? (
            <div className="space-y-2" aria-label={t("正在读取语音记录", "Loading audio history")} aria-busy="true">
              {[0, 1, 2, 3].map((i) => <div key={i} className="space-y-1.5 rounded-xl border border-zinc-200 px-3.5 py-3"><div className="h-3.5 w-24 animate-pulse rounded bg-zinc-200 motion-reduce:animate-none" /><div className="h-3 w-1/2 animate-pulse rounded bg-zinc-100 motion-reduce:animate-none" /></div>)}
            </div>
          ) : !hist.items.length ? (
            <div className="flex min-h-[160px] flex-col items-center justify-center rounded-xl border border-dashed border-zinc-300 px-6 text-center"><p className="text-sm font-medium text-zinc-700">{t("还没有语音记录", "No recordings yet")}</p><p className="mt-1 max-w-sm text-xs leading-5 text-zinc-500">{t("生成的语音会显示在这里，可播放或下载。", "Generated audio will appear here to play or download.")}</p></div>
          ) : (
            <div className="space-y-2">
              {hist.items.map((g) => (
                <article key={g.id} className="min-w-0 space-y-3 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-700">
                  <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="min-w-0 truncate text-sm font-medium">{g.voiceName}</h3><span className="text-xs text-zinc-500">{formatDate(g.createdAt, { dateStyle: "medium", timeStyle: "short" })}</span></div>
                  <p className="line-clamp-3 break-words text-sm leading-6 text-zinc-600">{g.text}</p>
                  <audio ref={audioRef} data-generation-id={g.id} controls preload="none" src={g.audioUrl} className="w-full" aria-label={t("{name} 生成的语音", "Speech generated with {name}", { name: g.voiceName })} />
                  <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                    <span className="mr-auto tabular-nums">{g.format.toUpperCase()} · {formatNumber(g.sampleRate / 1000)} kHz · {formatNumber(g.speed)}×</span>
                    <a href={`${g.audioUrl}?download=1`} className={btnCls}>{t("下载音频", "Download audio")}</a>
                    <button type="button" disabled={busy} onClick={() => setDeleteTarget({ type: "generation", item: g })} className={`${btnCls} hover:text-red-600`}>{t("删除记录", "Delete recording")}</button>
                  </div>
                </article>
              ))}
            </div>
          )}
          {hist.cursor && <button type="button" disabled={hist.loading || hist.more} onClick={() => void loadMoreHistory()} className="admin-button mt-4">{hist.more ? t("正在读取…", "Loading…") : t("加载更多", "Load more")}</button>}
        </div>
      </section>
      <ConfirmModal open={Boolean(deleteTarget)} danger confirmText={t("删除", "Delete")} onClose={() => setDeleteTarget(null)} onConfirm={remove} title={deleteTarget?.type === "voice" ? t("删除音色", "Delete voice") : t("删除语音记录", "Delete recording")} message={deleteTarget?.type === "voice" ? t("此音色和声音样本将被删除。", "This voice and its sample recording will be deleted.") : t("此记录和生成的音频文件将被删除。", "This recording and its audio file will be deleted.")} />
    </div>
  );
}

export default function AudioWorkspace({ canManageDefaults = false, availability }) {
  const { t } = useI18n();
  const ready = useSyncExternalStore(subscribeNothing, () => true, () => false);
  const [chosen, setChosen] = useState(null), [busy, setBusy] = useState(false);
  const initial = () => {
    const saved = readLocalSetting(PROVIDER_KEY);
    return AUDIO_PROVIDER_IDS.includes(saved) && (!availability || availability[saved]) ? saved : AUDIO_PROVIDER_IDS.find((id) => !availability || availability[id]) ?? AUDIO_PROVIDER_IDS[0];
  };
  const provider = chosen ?? (ready ? initial() : null), enabled = availability ? availability[provider] : true;
  return (
    <div className="space-y-6">
      <MediaWorkspaceHeading title={t("语音合成", "Text to speech")} description={t("选择或复刻音色，把文字变成自然语音。", "Choose or clone a voice, then turn text into natural speech.")} modelLabel={provider && AUDIO_PROVIDERS[provider].modelLabel} />
      {provider && <>
        <div role="radiogroup" aria-label={t("语音服务", "Speech service")} className="flex flex-wrap gap-2">
          {AUDIO_PROVIDER_IDS.map((id) => (
            <button
              key={id} type="button" role="radio" aria-checked={provider === id} disabled={busy} onClick={() => { setChosen(id); writeLocalSetting(PROVIDER_KEY, id); }}
              className={`inline-flex min-h-10 items-center gap-2 rounded-xl border px-4 text-sm transition-[border-color,color,transform] duration-150 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-60 ${provider === id ? "border-primary font-medium text-primary" : "border-zinc-200 text-zinc-600 hover:border-zinc-300 hover:text-zinc-900 dark:border-zinc-700"}`}
            >{AUDIO_PROVIDERS[id].name}{availability && !availability[id] && <span className="text-xs text-zinc-400">{t("待开通", "Not enabled")}</span>}</button>
          ))}
        </div>
        {availability && <MediaServiceNotice enabled={enabled} />}
        <AudioProviderWorkspace key={provider} provider={provider} canManageDefaults={canManageDefaults} serviceEnabled={enabled} onBusyChange={setBusy} />
      </>}
    </div>
  );
}
