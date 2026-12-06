const store = new Map(), MAX_ENTRIES = 10000;
let lastCleanup = Date.now();

function cleanup(now) {
  if (store.size < MAX_ENTRIES && now - lastCleanup < 60_000) return;
  lastCleanup = now;
  for (const [k, v] of store) if (v.resetTime <= now) store.delete(k);
  if (store.size > MAX_ENTRIES) for (const [k] of [...store.entries()].sort((a, b) => a[1].resetTime - b[1].resetTime).slice(0, store.size - MAX_ENTRIES)) store.delete(k);
}

export function rateLimit(key, { limit = 5, windowMs = 60_000 } = {}) {
  const now = Date.now(); cleanup(now);
  const data = store.get(key);
  if (!data || now > data.resetTime) { const resetTime = now + windowMs; store.set(key, { count: 1, resetTime }); return { success: true, remaining: limit - 1, resetTime }; }
  if (data.count >= limit) return { success: false, remaining: 0, resetTime: data.resetTime };
  return { success: true, remaining: limit - ++data.count, resetTime: data.resetTime };
}

export const getClientIP = (req) => req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
