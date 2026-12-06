export const CHAT_RATE_LIMIT = Object.freeze({ limit: 30, windowMs: 60_000 });
export const MAX_REQUEST_BYTES = 2_000_000;
export const TEXT_CHAT_MAX_REQUEST_BYTES = 12_582_912;
export const SSE_PADDING = " ".repeat(2048);
export const HEARTBEAT_INTERVAL_MS = 15_000;
