import StoredFile from '@/models/StoredFile';
import { workbenchError } from '@/lib/server/workbench/apiHelpers';
import { withProjectLock } from '@/lib/server/workbench/projectLock';
import { assertStoredFilesUnreferenced } from '@/lib/server/storage/references';
import { deleteStoredFileDocument } from '@/lib/server/storage/service';
import { assertMediaWriteLeaseActive } from '@/lib/media/server/userOperationLeases';
import { wb, withMediaLease } from '@/app/api/_helpers';

export const DELETE = wb(async (userId, _req, ctx) => {
  const { id } = await ctx.params;
  return withMediaLease(userId, 'ImageHistory', (lease) => withProjectLock(userId, 'task-creation', async () => {
    const file = await StoredFile.findOne({ userId, fileId: id, ownerType: 'image-result' });
    if (!file) throw workbenchError('图片记录不存在', 404);
    await assertStoredFilesUnreferenced(userId, [file]);
    await assertMediaWriteLeaseActive(lease);
    await deleteStoredFileDocument(file);
    return Response.json({ success: true });
  }));
});
