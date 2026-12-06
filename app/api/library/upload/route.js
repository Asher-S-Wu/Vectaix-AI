import { readMultipart } from '@/lib/server/files/uploads';
import { uploadLibrary } from '@/lib/server/files/service';
import { wb } from '@/app/api/_helpers';

export const POST = wb(async (userId, req) => {
  const data = await readMultipart(req, 100 * 1024 * 1024 + 262144);
  return Response.json({ files: await uploadLibrary(userId, data.getAll('files'), data.get('folderId')) });
});
