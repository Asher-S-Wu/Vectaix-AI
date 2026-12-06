import dbConnect from '@/lib/db';
import { getAuthPayload } from '@/lib/auth';
import { getClientIP, rateLimit } from '@/lib/rateLimit';
import { readMultipart } from '@/lib/server/files/uploads';
import { getManagedModel } from '@/lib/server/models/service';
import { uploadTemporaryDocument } from '@/lib/server/workbench/documents';
import { DOCUMENT_EXTENSIONS, getAttachmentCategory, getAttachmentInputType, getAttachmentLimits, getFileExtension, isSupportedUploadExtension } from '@/lib/shared/attachments';
import { getModelConfig, isImageGenerationModel, isMediaGenerationModel } from '@/lib/shared/models';
import { getImageModelConfig, validateImageReferences } from '@/lib/media/shared/models';
import { inspectUploadedFile } from '@/lib/server/storage/fileInspection';
import { cleanupExpiredTemporaryFiles, createStoredFile, serializeStoredFile } from '@/lib/server/storage/service';
import { assertMediaWriteLeaseActive } from '@/lib/media/server/userOperationLeases';
import { apiRoute, jsonError, withMediaLease } from '@/app/api/_helpers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = apiRoute(async (request) => {
  const user = await getAuthPayload(request);
  if (!user?.userId) return jsonError('未登录', 401);
  if (!rateLimit(`upload:${user.userId}:${getClientIP(request)}`, { limit: 30, windowMs: 10 * 60 * 1000 }).success) return jsonError('上传过于频繁，请稍后再试', 429);
  const formData = await readMultipart(request, 21 * 1024 * 1024);
  const file = formData.get('file');
  const kind = String(formData.get('kind') || 'chat').trim();
  const model = String(formData.get('model') || '').trim();
  if (!(file instanceof File)) return jsonError('缺少上传文件');
  if (kind !== 'chat' && kind !== 'avatar') return jsonError('上传用途不合法');
  const imageConfig = kind === 'chat' && isImageGenerationModel(model) ? getImageModelConfig(model) : null;
  const originalName = String(file.name || '').trim();
  const extension = getFileExtension(originalName);
  if (!extension || !isSupportedUploadExtension(extension)) return jsonError('不支持该文件类型');
  if (imageConfig) validateImageReferences(model, [file], { requireImages: true });
  const isDoc = DOCUMENT_EXTENSIONS.includes(extension);
  if (isDoc && (kind !== 'chat' || isMediaGenerationModel(model))) return jsonError('当前用途不支持文档');

  let payload = null;
  if (!isDoc) {
    const maxBytes = imageConfig ? imageConfig.maxImageBytes : getAttachmentLimits(getAttachmentCategory({ extension })).maxBytes;
    if (file.size <= 0 || file.size > maxBytes) return jsonError(`文件大小不能超过 ${Math.round(maxBytes / (1024 * 1024))}MB`);
    const input = Buffer.from(await file.arrayBuffer());
    const inspected = inspectUploadedFile(input, extension);
    if (!inspected) return jsonError('文件内容与扩展名不匹配');
    if (imageConfig) validateImageReferences(model, [{ name: originalName, type: inspected.mimeType, size: input.length }], { requireImages: true });
    if (kind === 'avatar' && inspected.category !== 'image') return jsonError('头像仅支持图片文件');
    if (kind === 'chat') {
      const modelConfig = isMediaGenerationModel(model) ? getModelConfig(model) : await getManagedModel();
      if (!modelConfig.nativeInputs.includes(getAttachmentInputType(inspected.category))) return jsonError('请选择图片或文档文件');
    }
    payload = { input, ...inspected };
  }

  await dbConnect();
  return withMediaLease(user.userId, 'Upload', async (mediaWriteLease) => {
    const result = isDoc ? await uploadTemporaryDocument({ userId: user.userId, file, mediaWriteLease })
      : (await assertMediaWriteLeaseActive(mediaWriteLease), serializeStoredFile(await createStoredFile({ userId: user.userId, originalName, extension, kind, mediaWriteLease, ...payload })));
    cleanupExpiredTemporaryFiles().catch((e) => console.error('[Storage] cleanup temporary files:', e));
    return Response.json(result, { status: 201 });
  });
}, { fallback: '文件上传失败', logPrefix: '[Upload] save file:', includeStatusCode: true });
