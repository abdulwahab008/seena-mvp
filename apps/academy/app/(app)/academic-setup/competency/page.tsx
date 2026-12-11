import { supabaseServer } from '@/lib/supabase/server';
import { CompetencyRegistry } from './competency-registry';

export const metadata = { title: 'Teacher competency' };

// Who can be recorded as able to teach a subject. Staff whose role was never set are offered too, as on the Teachers page.
const TEACHING_ROLES = ['subject_teacher', 'class_teacher', 'head_of_department', 'vice_principal', 'principal'];

export default async function CompetencyPage() {
  const supabase = await supabaseServer();

  const [{ data: staff }, { data: subjects }, { data: classLevels }, { data: competencies }] = await Promise.all([
    supabase.from('staff').select('id, full_name, login_role, user_id, also_teaches').eq('employment_status', 'active').order('full_name'),
    supabase.from('subject').select('id, name_en, is_active').order('name_en'),
    supabase.from('class_level').select('id, name_en, ordinal').eq('is_active', true).order('ordinal'),
    supabase.from('teacher_subject_competency').select('id, staff_id, subject_id, min_class_ordinal, max_class_ordinal, source'),
  ]);
  // Older records keep the role only on their login.
  const userIds = (staff ?? []).flatMap((s) => (!s.login_role && s.user_id ? [s.user_id] : []));
  const { data: logins } = userIds.length ? await supabase.from('app_user').select('user_id, app_role').in('user_id', userIds) : { data: [] };
  const loginRole = new Map((logins ?? []).map((u) => [u.user_id, u.app_role as string]));
  const roleOf = (s: { login_role: string | null; user_id: string | null }) => s.login_role ?? (s.user_id ? loginRole.get(s.user_id) : undefined) ?? null;
  const teachers = (staff ?? []).filter((s) => {
    const role = roleOf(s);
    return !role || TEACHING_ROLES.includes(role) || s.also_teaches;
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Teacher competency</h1>
        <p className="text-sm text-muted-foreground">
          Which subjects and class levels each teacher can teach, so allocation and substitution suggestions propose people
          who can actually take the class. Only teaching staff are listed: subject and class teachers, heads of department,
          the vice principal, the principal, and anyone marked &quot;Also teaches&quot; on their profile.
        </p>
      </div>
      <CompetencyRegistry
        staff={teachers.map((s) => ({ id: s.id, full_name: s.full_name }))}
        subjects={(subjects ?? []).filter((s) => s.is_active).map((s) => ({ id: s.id, name_en: s.name_en }))}
        staffNames={(staff ?? []).map((s) => ({ id: s.id, full_name: s.full_name }))}
        subjectNames={(subjects ?? []).map((s) => ({ id: s.id, name_en: s.is_active ? s.name_en : `${s.name_en} (inactive)` }))}
        classLevels={classLevels ?? []}
        competencies={competencies ?? []}
      />
    </div>
  );
}
