let audioCtx = null, soundBuffer = null, loadPromise = null;

function getCtx() {
  if (typeof window === "undefined" || !window.AudioContext) return null;
  if (!audioCtx || audioCtx.state === "closed") audioCtx = new window.AudioContext();
  return audioCtx;
}

function loadBuffer() {
  if (soundBuffer) return Promise.resolve(soundBuffer);
  if (loadPromise) return loadPromise;
  const ctx = getCtx();
  if (!ctx) return Promise.resolve(null);
  loadPromise = fetch("/audio/staplebops-01.aac").then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)).then((d) => (soundBuffer = d)).catch(() => null).finally(() => { loadPromise = null; });
  return loadPromise;
}

export function unlockCompletionSound() {
  const ctx = getCtx();
  if (ctx) Promise.resolve(ctx.resume?.()).then(() => loadBuffer()).catch(() => {});
}

export async function playCompletionSound(volume) {
  const raw = Number(volume), ctx = getCtx();
  if (!Number.isFinite(raw) || raw <= 0 || !ctx) return;
  if (ctx.state === "suspended") { try { await ctx.resume(); } catch { return; } }
  const buffer = soundBuffer || await loadBuffer();
  if (!buffer) return;
  try {
    const source = ctx.createBufferSource(), gain = ctx.createGain();
    gain.gain.value = Math.max(0, Math.min(1, raw / 100));
    source.buffer = buffer; source.connect(gain); gain.connect(ctx.destination); source.start(0);
  } catch { }
}
