import Conversation from '@/models/Conversation';
import WorkbenchTask from '@/models/WorkbenchTask';
import { readBody, requireObjectId, workbenchError } from '@/lib/server/workbench/apiHelpers';
import { requireProject } from '@/lib/server/workbench/catalog';
import { createTask } from '@/lib/server/workbench/tasks';
import { WORKBENCH_LIMITS } from '@/lib/server/workbench/config';
import { wb } from '@/app/api/_helpers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = wb(async (userId, req) => {
  const { searchParams } = new URL(req.url);
  const [projectId, conversationId] = [searchParams.get('projectId'), searchParams.get('conversationId')];
  if (conversationId && !await Conversation.exists({ _id: requireObjectId(conversationId), userId })) throw workbenchError('对话不存在', 404);
  if (projectId) await requireProject(userId, requireObjectId(projectId));
  const tasks = await WorkbenchTask.find({ userId, ...(projectId ? { projectId } : {}), ...(conversationId ? { conversationId } : {}) }).sort({ createdAt: -1 }).limit(100).lean();
  return Response.json({ tasks, limits: WORKBENCH_LIMITS });
});
export const POST = wb(async (userId, req) => Response.json(await createTask(userId, await readBody(req)), { status: 201 }));
