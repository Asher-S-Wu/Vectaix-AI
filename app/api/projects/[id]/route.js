import { requireProject, deleteProjectForUser } from '@/lib/server/workbench/catalog';
import { readBody, textField } from '@/lib/server/workbench/apiHelpers';
import { wb } from '@/app/api/_helpers';

export const GET = wb(async (userId, _req, ctx) => Response.json({ project: await requireProject(userId, (await ctx.params).id) }));
export const DELETE = wb(async (userId, _req, ctx) => Response.json(await deleteProjectForUser(userId, (await ctx.params).id)));
export const PUT = wb(async (userId, req, ctx) => {
  const project = await requireProject(userId, (await ctx.params).id);
  const body = await readBody(req);
  for (const [k, label, max] of [['name', '项目名称', 100], ['description', '项目介绍', 2000], ['instructions', '项目指令', 20000]]) {
    if (Object.hasOwn(body, k)) project[k] = textField(body[k], label, max, k === 'name');
  }
  await project.save();
  return Response.json({ project });
});
