import Link from 'next/link';
import { supabaseServer } from '@/lib/supabase/server';
import { pickActiveCampus } from '@/lib/campus-context';
import { getCurrentActor, one } from '@/lib/hr/current-role';
import { PageHeader } from '@/components/ui/page-header';
import { SectionTeachersGrid, type Current, type Section } from './teachers-desk';

export const dynamic = 'force-dynamic';

// Who can be given a subject in a section: anyone who teaches, including the principal and vice principal.
const TEACHING_ROLES = ['subject_teacher', 'class_teacher', 'head_of_department', 'vice_principal', 'principal'] as const;

export default async function TimetableTeachersPage() {
  const actor = await getCurrentActor();
  const canEdit = ['super_admin', 'owner', 'principal'].includes(actor?.role ?? '');
  const supabase = await supabaseServer();
  const { data: campuses } = await supabase.from('campus').select('id').eq('status', 'active').order('code');
  const campusId = (await pickActiveCampus(campuses))?.id;

  const [{ data: teachers }, { data: subjects }, { data: sections }, { data: classSubjects }, { data: allocations }, { data: noLogin }] = await Promise.all([
    supabase.from('app_user').select('user_id, full_name, app_role').in('app_role', TEACHING_ROLES).eq('status', 'active').order('full_name'),
    supabase.from('subject').select('id, name_en').eq('is_active', true).order('name_en'),
    campusId
      ? supabase.from('class_section').select('id, name, session_id, class_level_id, class_level(name_en, ordinal)').eq('campus_id', campusId).eq('is_active', true)
      : Promise.resolve({ data: [] as never[] }),
    campusId ? supabase.from('class_subject').select('class_level_id, subject_id, session_id').eq('campus_id', campusId) : Promise.resolve({ data: [] as never[] }),
    supabase.from('section_subject_teacher').select('section_id, subject_id, staff_id').eq('role', 'primary').is('effective_to', null),
    canEdit
      ? supabase.from('staff').select('id, login_role, also_teaches').is('user_id', null).eq('employment_status', 'active').order('full_name')
      : Promise.resolve({ data: [] as never[] }),
  ]);

  // Staff in a non-teaching role who also take classes ("Also teaches" on their profile).
  const { data: alsoTeach } = await supabase.from('staff').select('user_id').eq('also_teaches', true).eq('employment_status', 'active').not('user_id', 'is', null);
  const extraIds = (alsoTeach ?? []).flatMap((s) => (s.user_id && !(teachers ?? []).some((t) => t.user_id === s.user_id) ? [s.user_id] : []));
  const { data: extra } = extraIds.length ? await supabase.from('app_user').select('user_id, full_name, app_role').in('user_id', extraIds).eq('status', 'active') : { data: [] };
  const allTeachers = [...(teachers ?? []), ...(extra ?? [])].sort((a, b) => a.full_name.localeCompare(b.full_name));

  const subjectsOf = new Map<string, string[]>();
  for (const c of classSubjects ?? []) {
    const key = `${c.class_level_id}|${c.session_id}`;
    subjectsOf.set(key, [...(subjectsOf.get(key) ?? []), c.subject_id]);
  }
  const sectionRows: (Section & { ordinal: number })[] = (sections ?? [])
    .map((s) => {
      const cl = one(s.class_level);
      return {
        id: s.id,
        label: `${cl?.name_en ?? ''} ${s.name}`.trim(),
        classLevelId: s.class_level_id,
        subjectIds: [...new Set(subjectsOf.get(`${s.class_level_id}|${s.session_id}`) ?? [])],
        ordinal: cl?.ordinal ?? 0,
      };
    })
    .sort((a, b) => a.ordinal - b.ordinal || a.label.localeCompare(b.label));
  const current: Current = {};
  for (const a of allocations ?? []) if (a.staff_id) current[`${a.section_id}|${a.subject_id}`] = a.staff_id;
  // Teachers, and anyone whose role was never recorded; accountants and other non-teaching staff aren't counted.
  const teachingNoLogin = (noLogin ?? []).filter((s) => !s.login_role || s.also_teaches || (TEACHING_ROLES as readonly string[]).includes(s.login_role));

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader title="Teachers" description="Who teaches each subject in each class. The timetable puts that teacher in those periods." />

      {(subjects ?? []).length === 0 && (
        <p className="rounded-md border border-amber-400 bg-amber-50 p-3 text-sm text-amber-900">
          No subjects yet. Add them in{' '}
          <Link href="/academic-setup/curriculum" className="font-medium underline">
            Subjects &amp; Periods
          </Link>
          .
        </p>
      )}

      <section className="space-y-3 rounded-lg border bg-card p-5">
        <div>
          <h2 className="font-semibold">Teachers ({allTeachers.length})</h2>
          <p className="text-sm text-muted-foreground">Staff who have signed in with a teaching role. Only they can be given subjects and periods.</p>
        </div>
        {allTeachers.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nobody yet. Teachers appear here once they have a login.</p>
        ) : (
          <ul className="flex flex-wrap gap-2" data-testid="teacher-chips">
            {allTeachers.map((t) => (
              <li key={t.user_id} className="rounded-full border bg-background px-3 py-1 text-sm">
                {t.full_name}
              </li>
            ))}
          </ul>
        )}
      </section>

      {canEdit && teachingNoLogin.length > 0 && (
        <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" data-testid="teachers-without-login">
          {teachingNoLogin.length === 1 ? '1 teacher has' : `${teachingNoLogin.length} teachers have`} no login yet, so they can&apos;t be given subjects.{' '}
          <Link href="/staff/logins" className="font-medium underline">
            Give them logins
          </Link>
        </p>
      )}

      <section className="space-y-4 rounded-lg border bg-card p-5">
        <div>
          <h2 className="font-semibold">Subjects and teachers, class by class</h2>
          <p className="text-sm text-muted-foreground">
            Pick a class, choose the teacher for each subject and save. Teachers see these classes in Homework, Lesson Plans and Mark Entry.
          </p>
        </div>
        <SectionTeachersGrid
          sections={sectionRows.map(({ ordinal: _ordinal, ...s }) => s)}
          subjects={(subjects ?? []).map((s) => ({ id: s.id, label: s.name_en }))}
          teachers={allTeachers.map((t) => ({ id: t.user_id, label: t.full_name }))}
          current={current}
          canEdit={canEdit}
        />
      </section>
    </div>
  );
}
