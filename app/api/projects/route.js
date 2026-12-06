import WorkspaceProject from '@/models/WorkspaceProject';
import { readBody, textField } from '@/lib/server/workbench/apiHelpers';
import { wb } from '@/app/api/_helpers';

export const GET = wb(async (userId) => Response.json({ projects: await WorkspaceProject.find({ userId }).sort({ updatedAt: -1 }).lean() }));
export const POST = wb(async (userId, req) => {
  const body = await readBody(req);
  const project = await WorkspaceProject.create({
    userId, name: textField(body.name, '项目名称', 100, true),
    description: body.description === undefined ? '' : textField(body.description, '项目介绍', 2000),
    instructions: body.instructions === undefined ? '' : textField(body.instructions, '项目指令', 20000),
  });
  return Response.json({ project }, { status: 201 });
});
