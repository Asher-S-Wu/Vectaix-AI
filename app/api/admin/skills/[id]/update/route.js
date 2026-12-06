import { localizedRoute } from '@/lib/server/localizedRoute';
import { adminSkillsRoute } from '@/lib/server/skills/adminRoute';
import { updateManagedSkill } from '@/lib/server/skills/service';

export const runtime = 'nodejs';
export const POST = localizedRoute((request, { params }) => adminSkillsRoute(request, async () => updateManagedSkill((await params).id)));
