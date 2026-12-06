import { readBody } from '@/lib/server/workbench/apiHelpers';
import { copyToProject, fileMetadata } from '@/lib/server/files/service';
import { wb } from '@/app/api/_helpers';

export const POST = wb(async (userId, req, ctx) => Response.json({
  file: fileMetadata(await copyToProject(userId, (await ctx.params).id, (await readBody(req)).projectId)),
}));
