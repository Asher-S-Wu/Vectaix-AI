import { ownedConnection, assertExternalToolsEnabled } from '@/lib/server/integrations/connections';
import { testMcp } from '@/lib/server/integrations/mcp';
import { listRemoteFiles } from '@/lib/server/integrations/remotes';
import UserConnection from '@/models/UserConnection';
import { wb } from '@/app/api/_helpers';

export const runtime = 'nodejs';
export const POST = wb(async (userId, _req, ctx) => {
  await assertExternalToolsEnabled(userId);
  const c = await ownedConnection(userId, (await ctx.params).id, { secrets: true });
  const result = c.kind === 'mcp' ? await testMcp(c) : { files: await listRemoteFiles({ userId, connectionId: String(c._id) }) };
  await UserConnection.updateOne({ _id: c._id, userId }, { $set: { testedAt: new Date() } });
  return Response.json(result);
});
