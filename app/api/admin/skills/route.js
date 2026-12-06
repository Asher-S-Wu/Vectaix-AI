import { localizedRoute } from '@/lib/server/localizedRoute';
import { readBody } from '@/lib/server/workbench/apiHelpers';
import { adminSkillsRoute } from '@/lib/server/skills/adminRoute';
import { listManagedSkills, installManagedSkills } from '@/lib/server/skills/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = localizedRoute((request) => adminSkillsRoute(request, listManagedSkills));
export const POST = localizedRoute((request) => adminSkillsRoute(request, async () => installManagedSkills(await readBody(request))));
