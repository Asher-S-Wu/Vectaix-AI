import { getImageModelConfig, validateImageOptions, validateImageReferences } from "@/lib/media/shared/models";
import { getFileExtension } from "@/lib/shared/attachments";
import { inspectUploadedFile } from "@/lib/server/storage/fileInspection";
import { resolveMicuImageConfig } from "@/lib/modelRoutes";
import { generateAndStoreMicuImageFile } from "./micuImage";

const invalidImage = (message) => Object.assign(new Error(message), { status: 400 });

export function publicImageError(error) {
  const status = error?.status ?? error?.statusCode;
  if (Number.isInteger(status) && status >= 400 && status <= 499 && typeof error?.message === "string") {
    return { message: error.message, status };
  }
  if (status === 503 && error?.code === "SERVICE_NOT_CONFIGURED") {
    return { message: "图片服务尚未配置，请联系管理员", status };
  }
  return { message: "图片处理失败", status: 500 };
}

export async function resolveImageServiceConfig(model) {
  getImageModelConfig(model);
  return resolveMicuImageConfig();
}

export function getImageFeature(model, edit = false) {
  return `${getImageModelConfig(model).service}_image_${edit ? "edit" : "generate"}`;
}

export function validateImagePrompt(model, prompt) {
  const trimmed = typeof prompt === "string" ? prompt.trim() : "";
  if (!trimmed) throw invalidImage("请输入图片描述");
  const { promptMaxLength } = getImageModelConfig(model);
  if (trimmed.length > promptMaxLength) throw invalidImage(`图片描述最多支持 ${promptMaxLength} 个字符`);
  return trimmed;
}

export async function prepareImageRequest(body, { edit = false } = {}) {
  const options = validateImageOptions(body);
  const prompt = validateImagePrompt(options.model, body.prompt);
  const images = edit ? body.images : [];
  validateImageReferences(options.model, images, { requireImages: edit });
  const normalizedImages = [];
  for (const image of images) {
    if (!(image instanceof File)) throw invalidImage("参考图片无效");
    const input = Buffer.from(await image.arrayBuffer());
    const inspected = inspectUploadedFile(input, getFileExtension(image.name));
    if (!inspected) throw invalidImage("图片内容与文件格式不一致");
    normalizedImages.push(new File([input], image.name, { type: inspected.mimeType }));
  }
  validateImageReferences(options.model, normalizedImages, { requireImages: edit });
  return { options, prompt, images: normalizedImages };
}

export async function createAndStoreImageFiles({ count = 1, onFileSaved, images = [], prompt, model, size, quality, ...context }) {
  const options = validateImageOptions({ model, size, quality, count });
  validateImagePrompt(model, prompt);
  validateImageReferences(model, images);
  const connection = await resolveImageServiceConfig(options.model);
  const results = await Promise.all(Array.from({ length: options.count }, async () => {
    try {
      const saved = await generateAndStoreMicuImageFile({ ...context, ...options, prompt, images, connection });
      onFileSaved?.(saved);
      const { fileId, url, mimeType, name, size: bytes } = saved;
      return { success: true, fileId, url, mimeType, name, size: bytes };
    } catch (error) {
      const { message, status } = publicImageError(error);
      return { success: false, message, status };
    }
  }));
  return { results };
}
