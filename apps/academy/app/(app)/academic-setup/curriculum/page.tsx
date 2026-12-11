import { supabaseServer } from '@/lib/supabase/server';
import { CurriculumMapper } from './curriculum-mapper';
import { PeriodsTable } from './periods-table';
import { StagesPanel, type Stage } from './stages-panel';
import { PageHeader } from '@/components/ui/page-header';
import { pickActiveCampus } from '@/lib/campus-context';
import { weekPeriods, weeklyTeachingPeriods } from '@/lib/weekly-periods';
import Link from '@/components/app-link';
import { cn } from '@/lib/utils';
import { schoolDays } from '@/lib/school-days';

export const metadata = { title: 'Subjects & Periods' };

export default async function CurriculumPage({ searchParams }: { searchParams: Promise<{ group?: string }> }) {
  const { group: groupParam } = await searchParams;
  const supabase = await supabaseServer();

  // Picks the alphabetically-first active campus, same as every other
  // campus-selecting page in this app (fees/challans, fees/reports, ...) —
  // deriving the acting user's OWN campus assignment instead is a real,
  // cross-cutting gap affecting all of those pages equally, not something
  // to solve one-off here. What IS specific and fixable here: the session
  // query used to ignore is_current AND the chosen campus entirely,
  // picking whichever session anywhere in the tenant happened to start
  // most recently — a genuinely wrong session for a multi-campus tenant,
  // not just a UX nicety. Tied to campus_id (or the shared campus_id IS
  // NULL sessions) and is_current, matching the fees pages' own pattern.
  const { data: campuses } = await supabase.from('campus').select('id, working_days').eq('status', 'active').order('code');
  const campus = await pickActiveCampus(campuses);
  const campusId = campus?.id;
  const { data: sessions } = campusId
    ? await supabase
        .from('academic_session')
        .select('id')
        .or(`campus_id.eq.${campusId},campus_id.is.null`)
        .eq('is_current', true)
        .order('starts_on', { ascending: false })
        .limit(1)
    : { data: null };
  const sessionId = sessions?.[0]?.id;

  const [{ data: classLevels }, { data: subjects }, { data: mappings }, { data: weeklyLoad }, { data: templates }, { data: rules }, { data: sections }, { data: stageRows }, { data: stageSubjects }] = await Promise.all([
    supabase.from('class_level').select('id, code, name_en, ordinal, curriculum_stage_id, last_period').eq('is_active', true).order('ordinal'),
    supabase.from('subject').select('id, code, name_en').eq('is_active', true).order('name_en'),
    campusId && sessionId
      ? supabase
          .from('class_subject')
          .select('id, class_level_id, subject_id, weekly_periods, is_compulsory, elective_bucket, stream_id')
          .eq('campus_id', campusId)
          .eq('session_id', sessionId)
      : Promise.resolve({ data: [] as never[] }),
    campusId && sessionId
      ? supabase
          .from('v_class_weekly_period_load')
          .select('class_level_id, total_weekly_periods')
          .eq('campus_id', campusId)
          .eq('session_id', sessionId)
          .is('stream_id', null)
      : Promise.resolve({ data: [] as never[] }),
    campusId
      ? supabase.from('bell_template').select('id, shift, is_default, bell_period(kind, period_no)').eq('campus_id', campusId)
      : Promise.resolve({ data: [] as never[] }),
    campusId
      ? supabase
          .from('bell_calendar_rule')
          .select('shift, weekday, precedence, bell_template_id')
          .eq('campus_id', campusId)
          .not('weekday', 'is', null)
          .is('date_from', null)
      : Promise.resolve({ data: [] as never[] }),
    campusId
      ? supabase.from('class_section').select('class_level_id, shift').eq('campus_id', campusId).eq('is_active', true)
      : Promise.resolve({ data: [] as never[] }),
    supabase.from('curriculum_stage').select('id, name, created_at').order('created_at'),
    supabase.from('curriculum_stage_subject').select('stage_id, subject_id, weekly_periods, elective_bucket'),
  ]);
  // This campus's own class settings: classes it doesn't teach are left out, and its own "goes home after".
  const { data: campusClasses } = campusId
    ? await supabase.from('campus_class_level').select('class_level_id, last_period, is_offered').eq('campus_id', campusId)
    : { data: [] };
  const own = new Map((campusClasses ?? []).map((r) => [r.class_level_id, r]));
  const taught = (classLevels ?? [])
    .filter((c) => own.get(c.id)?.is_offered !== false)
    .map((c) => ({ ...c, last_period: own.has(c.id) ? own.get(c.id)!.last_period : c.last_period }));
  const { data: streams } = await supabase.from('stream').select('id, name_en, applies_from_ordinal').eq('is_active', true).order('name_en');
  const group = (streams ?? []).find((s) => s.id === groupParam) ?? null;
  // A group's own subjects come on top of the ones every group takes, so its week counts both.
  const commonTotals = Object.fromEntries(
    taught.map((c) => [
      c.id,
      weekPeriods((mappings ?? []).filter((m) => m.stream_id === null && m.class_level_id === c.id).map((m) => ({ weeklyPeriods: m.weekly_periods, electiveBucket: m.elective_bucket }))),
    ]),
  );

  // Stages in the order of their youngest class; empty ones last.
  const firstOrdinal = (stageId: string) => Math.min(...(classLevels ?? []).filter((c) => c.curriculum_stage_id === stageId).map((c) => c.ordinal), Infinity);
  const nameOfSubject = new Map((subjects ?? []).map((s) => [s.id, s.name_en]));
  const stages: Stage[] = (stageRows ?? [])
    .map((st) => ({
      id: st.id,
      name: st.name,
      subjects: (stageSubjects ?? [])
        .filter((x) => x.stage_id === st.id && nameOfSubject.has(x.subject_id))
        .map((x) => ({ subjectId: x.subject_id, weeklyPeriods: x.weekly_periods, electiveBucket: x.elective_bucket }))
        .sort((a, b) => nameOfSubject.get(a.subjectId)!.localeCompare(nameOfSubject.get(b.subjectId)!)),
    }))
    .sort((a, b) => firstOrdinal(a.id) - firstOrdinal(b.id));

  // How many teaching periods each class has in a week, from the campus's bell timings. A class with
  // sections in both shifts gets the shorter week, so its subjects fit either.
  const days = schoolDays(campus?.working_days);
  const weeklyPeriods = Object.fromEntries(
    taught.map((c) => {
      const shifts = [...new Set((sections ?? []).filter((s) => s.class_level_id === c.id).map((s) => s.shift))];
      const weeks = (shifts.length ? shifts : ['MORNING']).flatMap((sh) => weeklyTeachingPeriods(sh, days, templates ?? [], rules ?? [], c.last_period) ?? []);
      return [c.id, weeks.length ? Math.min(...weeks) : null];
    }),
  );

  return (
    <div className="space-y-6">
      <PageHeader title="Subjects & Periods" description="Choose the subjects each class studies, and how many periods a week. The timetable is made from this." />
      {!campusId || !sessionId ? (
        <p className="text-sm text-muted-foreground">No campus or current school year found. Set them up first.</p>
      ) : (
        <>
          <StagesPanel
            stages={stages}
            classes={(classLevels ?? []).map((c) => ({ id: c.id, name_en: c.name_en, stageId: c.curriculum_stage_id }))}
            subjects={subjects ?? []}
          />
          {(streams ?? []).length > 0 && (
            <nav className="flex flex-wrap items-center gap-2 text-sm" aria-label="Group" data-testid="group-picker">
              <span className="text-muted-foreground">Subjects for:</span>
              {[{ id: null, name_en: 'All students' }, ...(streams ?? [])].map((s) => (
                <Link
                  key={s.id ?? 'all'}
                  href={s.id ? `?group=${s.id}` : '?'}
                  aria-current={(group?.id ?? null) === s.id ? 'page' : undefined}
                  className={cn('rounded-full border px-3 py-1', (group?.id ?? null) === s.id ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}
                >
                  {s.name_en}
                </Link>
              ))}
              {group && <span className="text-xs text-muted-foreground">Only {group.name_en} sections study these, on top of the subjects under All students.</span>}
            </nav>
          )}
          <PeriodsTable
            key={group?.id ?? 'all'}
            campusId={campusId}
            sessionId={sessionId}
            streamId={group?.id ?? null}
            classLevels={taught.filter((c) => !group || c.ordinal >= (group.applies_from_ordinal ?? 0))}
            subjects={subjects ?? []}
            mappings={(mappings ?? []).filter((m) => m.stream_id === (group?.id ?? null))}
            weeklyPeriods={weeklyPeriods}
            commonTotals={group ? commonTotals : undefined}
            stages={group ? [] : stages}
          />
          <details className="rounded-lg border bg-card p-4">
            <summary className="cursor-pointer select-none text-sm font-medium">More options: electives, groups, copying between classes</summary>
            <div className="pt-4">
              <CurriculumMapper
                campusId={campusId}
                sessionId={sessionId}
                classLevels={taught}
                subjects={subjects ?? []}
                mappings={mappings ?? []}
                weeklyLoad={weeklyLoad ?? []}
                weeklyPeriods={weeklyPeriods}
              />
            </div>
          </details>
        </>
      )}
    </div>
  );
}
