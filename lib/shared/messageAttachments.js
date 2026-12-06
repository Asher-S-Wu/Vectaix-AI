import { formatFileSize } from "@/lib/shared/attachments";

export function formatAttachmentMeta(file, locale = "zh") {
  if (!file) return "";
  return [file.extension ? file.extension.toUpperCase() : "", formatFileSize(file.size, locale)].filter(Boolean).join(" · ");
}
