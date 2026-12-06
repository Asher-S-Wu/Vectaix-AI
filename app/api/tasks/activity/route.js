import WorkbenchTask from '@/models/WorkbenchTask';
import { wb } from '@/app/api/_helpers';

export const GET = wb(async (userId) => Response.json({
  tasks: await WorkbenchTask.find({ userId }).sort({ createdAt: -1 }).limit(100).select('_id status conversationId').lean(),
}));
