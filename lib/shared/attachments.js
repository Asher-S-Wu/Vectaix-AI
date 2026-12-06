export const IMAGE_MIME_TYPES = Object.freeze(["image/jpeg", "image/png", "image/gif", "image/webp"]);
export const DOCUMENT_EXTENSIONS = Object.freeze(["pdf", "doc", "docx", "ppt", "pptx", "xls", "xlsx", "csv", "txt", "md"]);
export const MAX_CHAT_ATTACHMENTS = 5;

const IMAGE_EXTENSIONS = ["jpg", "jpeg", "png", "gif", "webp"];
const VIDEO_MIME_TYPES = ["video/mp4", "video/quicktime", "video/webm", "video/x-m4v"];
const VIDEO_EXTENSIONS = ["mp4", "mov", "webm", "m4v"];
const AUDIO_MIME_TYPES = ["audio/mpeg", "audio/mp3", "audio/wav", "audio/x-wav", "audio/mp4", "audio/x-m4a", "audio/aac", "audio/ogg", "audio/webm"];
const AUDIO_EXTENSIONS = ["mp3", "wav", "m4a", "aac", "ogg", "weba"];
const UPLOAD_EXTENSIONS = new Set([...IMAGE_EXTENSIONS, ...DOCUMENT_EXTENSIONS, ...VIDEO_EXTENSIONS, ...AUDIO_EXTENSIONS]);
const CATEGORIES = new Set(["image", "video", "audio", "document"]);
const DEFAULT_LIMIT = Object.freeze({ maxBytes: 20 * 1024 * 1024 });

export const normalizeMimeType = (value) => (typeof value === "string" ? value.split(";")[0].trim().toLowerCase() : "");

export function getFileExtension(name) {
  if (typeof name !== "string") return "";
  const trimmed = name.trim().toLowerCase();
  const index = trimmed.lastIndexOf(".");
  return index >= 0 && index < trimmed.length - 1 ? trimmed.slice(index + 1) : "";
}

export const isSupportedUploadExtension = (extension) => UPLOAD_EXTENSIONS.has(String(extension || "").toLowerCase());

export function getAttachmentCategory({ extension, mimeType }) {
  const ext = String(extension || "").toLowerCase();
  const mime = normalizeMimeType(mimeType);
  if (DOCUMENT_EXTENSIONS.includes(ext)) return "document";
  if (IMAGE_MIME_TYPES.includes(mime) || IMAGE_EXTENSIONS.includes(ext)) return "image";
  if (VIDEO_MIME_TYPES.includes(mime) || VIDEO_EXTENSIONS.includes(ext)) return "video";
  if (AUDIO_MIME_TYPES.includes(mime) || AUDIO_EXTENSIONS.includes(ext)) return "audio";
  return "";
}

export const getAttachmentLimits = (category) => (CATEGORIES.has(category) ? DEFAULT_LIMIT : null);

export function getAttachmentInputType(category) {
  const normalized = String(category || "").toLowerCase();
  return CATEGORIES.has(normalized) ? normalized : "";
}

export function formatFileSize(size, locale = "zh") {
  const bytes = Number(size);
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${new Intl.NumberFormat(locale).format(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes >= 10 * 1024 ? 0 : 1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
}

export function getAttachmentAcceptForModel({ supportsImages, supportsVideo = false, supportsAudio = false, supportsDocuments = false }) {
  const accept = [
    ...(supportsDocuments ? DOCUMENT_EXTENSIONS.map((ext) => `.${ext}`) : []),
    ...(supportsImages ? IMAGE_MIME_TYPES : []),
    ...(supportsVideo ? VIDEO_MIME_TYPES : []),
    ...(supportsAudio ? AUDIO_MIME_TYPES : []),
  ];
  return accept.length ? [...new Set(accept)].join(",") : "";
}
