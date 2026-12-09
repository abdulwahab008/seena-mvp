import Link from 'next/link';
import { supabaseServer } from '@/lib/supabase/server';
import { pickActiveCampus } from '@/lib/campus-context';
import { getCurrentActor, one } from '@/lib/hr/current-role';
import { PageHeader } from '@/components/ui/page-header';
import { BulkAssign, SectionTeachersGrid, TeacherDays, type Current, type Section } from './teachers-desk';
import { lessonDays } from '@/lib/school-days';
import { TEACHING_ROLES, teachingStaff } from '@/lib/teaching-staff';
import { schoolDays } from '@/lib/school-days';
import { cn } from '@/lib/utils';

export const dynamic = 'force-dynamic';

// Who can be given a subject in a section: anyone who teaches, including the principal and vice principal.

export default async function TimetableTeachersPage() {
  const actor = await getCurrentActor();
  const canEdit = ['super_admin', 'owner', 'principal'].includes(actor?.role ?? '');
  const supabase = await supabaseServer();
  const { data: campuses } = await supabase.from('campus').select('id, working_days').eq('status', 'active').order('code');
  const campus = await pickActiveCampus(campuses);
  const campusId = campus?.id;
  // Only this session's sections: a new session copies them and leaves last year's active.
  const { data: currentSession } = campusId
    ? await supabase.from('academic_session').select('id').or(`campus_id.eq.${campusId},campus_id.is.null`).eq('is_current', true).order('campus_id', { nullsFirst: false }).limit(1).maybeSingle()
    : { data: null };

  const [allTeachers, { data: subjects }, { data: sections }, { data: classSubjects }, { data: allocations }, { data: noLogin }] = await Promise.all([
    teachingStaff(supabase),
    supabase.from('subject').select('id, name_en').eq('is_active', true).order('name_en'),
    campusId && currentSession
      ? supabase.from('class_section').select('id, name, session_id, class_level_id, class_level(name_en, ordinal)').eq('campus_id', campusId).eq('session_id', currentSession.id).eq('is_active', true)
      : Promise.resolve({ data: [] as never[] }),
    campusId ? supabase.from('class_subject').select('class_level_id, subject_id, session_id, weekly_periods').eq('campus_id', campusId) : Promise.resolve({ data: [] as never[] }),
    supabase.from('section_subject_teacher').select('section_id, subject_id, staff_id').eq('role', 'primary').is('effective_to', null),
    canEdit
      ? supabase.from('staff').select('id, login_role, also_teaches').is('user_id', null).eq('employment_status', 'active').order('full_name')
      : Promise.resolve({ data: [] as never[] }),
  ]);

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
        className: cl?.name_en ?? '',
        classLevelId: s.class_level_id,
        subjectIds: [...new Set(subjectsOf.get(`${s.class_level_id}|${s.session_id}`) ?? [])],
        ordinal: cl?.ordinal ?? 0,
      };
    })
    .sort((a, b) => a.ordinal - b.ordinal || a.label.localeCompare(b.label));
  // A teacher's week: the periods of every class subject they teach, against the periods the school week has.
  const { data: mainTiming } = campusId
    ? await supabase.from('bell_template').select('bell_period(kind)').eq('campus_id', campusId).eq('shift', 'MORNING').eq('is_default', true).maybeSingle()
    : { data: null };
  const weekPeriods = (mainTiming?.bell_period ?? []).filter((p) => p.kind === 'TEACHING').length * schoolDays(campus?.working_days).length;
  const periodsOf = new Map((classSubjects ?? []).map((c) => [`${c.class_level_id}|${c.session_id}|${c.subject_id}`, c.weekly_periods ?? 0]));
  const sectionOf = new Map((sections ?? []).map((s) => [s.id, s]));
  const { data: staffDays } = await supabase.from('staff').select('user_id, teaching_days').in('user_id', allTeachers.map((t) => t.user_id));
  const daysOf = new Map((staffDays ?? []).map((s) => [s.user_id, s.teaching_days]));
  const load = new Map<string, number>();
  for (const a of allocations ?? []) {
    const s = sectionOf.get(a.section_id);
    if (!s || !a.staff_id) continue;
    load.set(a.staff_id, (load.get(a.staff_id) ?? 0) + (periodsOf.get(`${s.class_level_id}|${s.session_id}|${a.subject_id}`) ?? 0));
  }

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
          <p className="text-sm text-muted-foreground">
            Staff with a teaching login, and how many periods a week they teach{weekPeriods > 0 && ` out of the ${weekPeriods} in the school week`}.
          </p>
        </div>
        {allTeachers.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nobody yet. Teachers appear here once they have a login.</p>
        ) : (
          <ul className="flex flex-wrap gap-2" data-testid="teacher-chips">
            {allTeachers.map((t) => (
              <li
                key={t.user_id}
                data-testid={`teacher-load-${t.full_name.replace(/\s+/g, '-')}`}
                className={cn('rounded-full border bg-background px-3 py-1 text-sm', weekPeriods > 0 && (load.get(t.user_id) ?? 0) > weekPeriods && 'border-amber-400 bg-amber-50 text-amber-900')}
                title={weekPeriods > 0 && (load.get(t.user_id) ?? 0) > weekPeriods ? 'More periods than the school week has' : undefined}
              >
                {t.full_name} <span className="tabular-nums text-muted-foreground">· {load.get(t.user_id) ?? 0} periods</span>
                {canEdit && <TeacherDays userId={t.user_id} name={t.full_name} schoolDays={lessonDays(campus?.working_days)} days={daysOf.get(t.user_id) ?? null} />}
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

      {canEdit && allTeachers.length > 0 && sectionRows.length > 0 && (
        <details className="rounded-lg border bg-card p-5">
          <summary className="cursor-pointer select-none font-semibold">One teacher for a subject in many classes</summary>
          <p className="mb-3 mt-1 text-sm text-muted-foreground">For example, Mr Ali teaches English in every section of Classes 6, 7 and 8.</p>
          <BulkAssign
            sections={sectionRows.map(({ ordinal: _ordinal, ...s }) => s)}
            subjects={(subjects ?? []).map((s) => ({ id: s.id, label: s.name_en }))}
            teachers={allTeachers.map((t) => ({ id: t.user_id, label: t.full_name }))}
          />
        </details>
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
