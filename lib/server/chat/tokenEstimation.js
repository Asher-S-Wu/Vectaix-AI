export function estimateChatInputTokens({ inputPayload, files = [] } = {}) {
  let imageCount = 0;
  const serialized = JSON.stringify(inputPayload, (_, v) => (v && typeof v === "object" && ["input_image", "image_url", "image"].includes(v.type) ? (imageCount++, { type: v.type, image: "[image]" }) : v));
  const total = Math.ceil(Buffer.byteLength(serialized || "", "utf8") / 3) + Math.max(imageCount, files.filter((f) => f.category === "image").length) * 4096;
  if (!Number.isSafeInteger(total) || total < 0) throw new Error("聊天输入 token 预估超出安全范围");
  return total;
}
