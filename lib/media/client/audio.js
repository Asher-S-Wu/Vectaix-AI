import { clientText } from "@/lib/shared/i18n.mjs";

export function createAudioClient(provider) {
  const base = `/api/media/audio/${provider}`;

  async function request(path, init = {}) {
    let response;
    try { response = await fetch(`${base}${path}`, init); }
    catch (error) {
      if (error.name === "AbortError") throw error;
      throw new Error(clientText("网络连接失败，请稍后再试", "Connection failed. Please try again later."), { cause: error });
    }
    if (!response.ok) {
      const data = await response.json();
      throw new Error(data.message || data.error || clientText("语音请求失败", "The audio request failed"));
    }
    return response;
  }

  const json = (path, init) => request(path, init).then((res) => res.json());
  const postJson = (path, body, signal) => request(path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal,
  });

  return {
    listVoices: ({ signal } = {}) => json("/voices", { signal }),
    createGeneration: (input) => postJson("/generations", input).then((res) => res.json()),
    listGenerations: ({ cursor } = {}) => json(`/generations${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`),
    deleteGeneration: (id) => json(`/generations/${encodeURIComponent(id)}`, { method: "DELETE" }),
    async previewVoice(voiceId, { signal } = {}) {
      const blob = await (await postJson("/preview", { voiceId }, signal)).blob();
      if (!blob.size) throw new Error(clientText("试听音频为空", "The voice preview is empty"));
      return URL.createObjectURL(blob);
    },
    createVoice: (form) => json("/voices", { method: "POST", body: form }),
    refreshVoice: (id) => json(`/voices/${encodeURIComponent(id)}`),
    deleteVoice: (id) => json(`/voices/${encodeURIComponent(id)}`, { method: "DELETE" }),
  };
}
