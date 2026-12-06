import { localizedRoute } from '@/lib/server/localizedRoute';
import { readBody } from '@/lib/server/workbench/apiHelpers';
import { adminSkillsRoute } from '@/lib/server/skills/adminRoute';
import { setManagedSkillEnabled, deleteManagedSkill } from '@/lib/server/skills/service';

export const runtime = 'nodejs';
export const PATCH = localizedRoute((request, { params }) => adminSkillsRoute(request, async () => setManagedSkillEnabled((await params).id, (await readBody(request)).enabled)));
export const DELETE = localizedRoute((request, { params }) => adminSkillsRoute(request, async () => deleteManagedSkill((await params).id)));
