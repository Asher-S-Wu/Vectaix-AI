import { readBody } from '@/lib/server/workbench/apiHelpers';
import UserConnection from '@/models/UserConnection';
import { ownedConnection, updateConnection, serializeConnection } from '@/lib/server/integrations/connections';
import { wb } from '@/app/api/_helpers';

export const runtime = 'nodejs';
export const PATCH = wb(async (userId, req, ctx) => Response.json({ connection: serializeConnection(await updateConnection(userId, (await ctx.params).id, await readBody(req))) }));
export const DELETE = wb(async (userId, _req, ctx) => {
  const c = await ownedConnection(userId, (await ctx.params).id);
  await UserConnection.deleteOne({ _id: c._id, userId });
  return Response.json({ deleted: true });
});
