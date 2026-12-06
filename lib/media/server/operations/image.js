import { beginMediaWriteLease, endMediaWriteLease, assertMediaWriteLeaseActive } from "@/lib/media/server/userOperationLeases";
import { createAndStoreImageFiles, prepareImageRequest, publicImageError, resolveImageServiceConfig } from "@/lib/media/server/imageService";

export function generateImage(input) {
  return executeImageOperation(input);
}

export async function executeImageOperation({ userId, body, signal }, { edit = false } = {}) {
  let lease = null;
  let batch = null;
  try {
    const { options, prompt, images } = await prepareImageRequest(body, { edit });
    await resolveImageServiceConfig(options.model);
    lease = await beginMediaWriteLease(userId);
    await assertMediaWriteLeaseActive(lease);
    batch = await createAndStoreImageFiles({
      ...options, prompt, images, userId, signal, mediaWriteLease: lease, ownerType: "image-result", ownerId: userId,
    });
    const success = batch.results.some((item) => item.success);
    return {
      data: { success, results: batch.results, ...(!success ? { message: batch.results[0].message } : {}) },
      status: success ? 200 : batch.results[0].status,
    };
  } catch (error) {
    console.error("[Media] image:", { name: error?.name, code: error?.code, status: error?.status, requestId: error?.requestId });
    if (batch?.results.some((item) => item.success)) return { data: { success: true, results: batch.results }, status: 200 };
    const { message, status } = publicImageError(error);
    return { data: { success: false, ...(batch ? { results: batch.results } : {}), message }, status };
  } finally {
    if (lease) await endMediaWriteLease(lease).catch((error) => console.error("[Media] release image write lease:", error.name));
  }
}
