import { clientText } from "@/lib/shared/i18n.mjs";

async function requestImage(url, init, signal, failMsg, emptyMsg) {
  const response = await fetch(url, { method: "POST", ...init, signal });
  const data = await response.json().catch(() => ({}));
  signal?.throwIfAborted();
  if (!response.ok) throw Object.assign(new Error(data?.message || data?.error || failMsg), { results: data.results });
  if (!Array.isArray(data.results) || !data.results.length) throw new Error(emptyMsg);
  return data.results;
}

export function generateImage(input, { signal } = {}) {
  return requestImage(
    "/api/media/image",
    { headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) },
    signal,
    clientText("图片生成失败", "Image generation failed"),
    clientText("图片服务返回了空结果", "The image service returned an empty result"),
  );
}

export function editImage({ model, prompt, size, quality, count, images }, { signal } = {}) {
  const formData = new FormData();
  for (const [k, v] of Object.entries({ model, prompt, size, count })) formData.append(k, v);
  if (quality !== undefined) formData.append("quality", quality);
  images.forEach((image) => formData.append("images", image));
  return requestImage(
    "/api/media/image/edit",
    { body: formData },
    signal,
    clientText("图片编辑失败", "Image editing failed"),
    clientText("图片编辑服务返回了空结果", "The image editing service returned an empty result"),
  );
}
