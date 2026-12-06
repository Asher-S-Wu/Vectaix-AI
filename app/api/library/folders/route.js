import FileFolder from '@/models/FileFolder';
import { readBody, textField } from '@/lib/server/workbench/apiHelpers';
import { requireFolder } from '@/lib/server/files/service';
import { withProjectLock } from '@/lib/server/workbench/projectLock';
import { wb } from '@/app/api/_helpers';

export const POST = wb(async (userId, req) => {
  const body = await readBody(req);
  return withProjectLock(userId, 'folders', async () => {
    const parent = await requireFolder(userId, body.parentId);
    return Response.json({ folder: await FileFolder.create({ userId, parentId: parent?._id || null, name: textField(body.name, '文件夹名称', 200, true) }) });
  });
});
