import { apiRequest } from "@/lib/client/apiClient";

export function uploadPrivateFile(file, { kind = "chat", model = "", signal } = {}) {
  const body = new FormData();
  body.append("file", file); body.append("kind", kind);
  if (model) body.append("model", model);
  return apiRequest("/api/upload", { method: "POST", body, credentials: "same-origin", signal });
}

export async function deleteTemporaryFile(fileId) {
  return Boolean(fileId) && (await fetch(`/api/files/${encodeURIComponent(fileId)}`, { method: "DELETE", credentials: "same-origin" })).ok;
}
