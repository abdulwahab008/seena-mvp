import { supabaseServer } from '@/lib/supabase/server';
import { CreateVersionForm } from './create-version-form';
import { TimetableGrid, type BusyTeacher, type SlotRow } from './timetable-grid';
import { AutofillControls } from './autofill-controls';
import { pickActiveCampus } from '@/lib/campus-context';
import { lessonDays } from '@/lib/school-days';
import { dayTemplateId } from '@/lib/weekly-periods';
import { ActionForm } from '@/components/action-form';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import Link from '@/components/app-link';
import { currentRole} from '@/lib/transport/rpc';
import { saveTimetableRules } from './rules-actions';
import { teachingStaff } from '@/lib/teaching-staff';
import { CheckPanel, ClassTally } from './check-panel';
import { SetupChecklist } from './setup-checklist';
import type { CheckIssue } from '@/lib/timetable-check';
import { allRows } from '@/lib/supabase/all-rows';

export const metadata = { title: 'Build timetable' };

export default async function TimetablePage({
  searchParams,
}: {
  searchParams: Promise<{ version?: string; section?: string }>;
}) {
  const { version: versionParam, section: sectionParam } = await searchParams;
  const supabase = await supabaseServer();

  const { data: campuses } = await supabase
    .from('campus')
    .select('id, working_days')
    .eq('status', 'active')
    .order('code');
  const campus = await pickActiveCampus(campuses);
  const campusId = campus?.id;

  const { data: sessions } = campusId
    ? await supabase.from('academic_session').select('id').or(`campus_id.eq.${campusId},campus_id.is.null`).eq('is_current', true).order('campus_id', { nullsFirst: false }).limit(1)
    : { data: [] as never[] };
  const sessionId = sessions?.[0]?.id;

  const { data: versions } =
    campusId && sessionId
      ? await supabase
          .from('timetable_version')
          .select(
            'id, name, shift, status, version_no, effective_from, effective_to, warning_count',
          )
          .eq('campus_id', campusId)
          .eq('session_id', sessionId)
          .order('created_at', { ascending: false })
      : { data: [] as never[] };

  const versionId = versionParam ?? versions?.[0]?.id;
  const selectedVersion = versions?.find((v) => v.id === versionId);

  const { data: allSections } =
    campusId && sessionId
      ? await supabase
          .from('class_section')
          .select('id, name, shift, class_level_id, stream_id, class_level:class_level_id(name_en, code, last_period, ordinal)')
          .eq('campus_id', campusId)
          .eq('session_id', sessionId)
          .eq('is_active', true)
          .order('name')
      : { data: [] as never[] };
  const ordinalOf = (s: NonNullable<typeof allSections>[number]) => (Array.isArray(s.class_level) ? s.class_level[0] : s.class_level)?.ordinal ?? 0;
  allSections?.sort((a, b) => ordinalOf(a) - ordinalOf(b) || a.name.localeCompare(b.name));

  // A timetable is for one shift, so only that shift's classes can be picked and filled.
  const sections = selectedVersion ? (allSections ?? []).filter((s) => s.shift === selectedVersion.shift) : allSections;
  const sectionId = (sections ?? []).find((s) => s.id === sectionParam)?.id ?? sections?.[0]?.id;

  // The grid's rows are the campus's teaching periods for this shift, with their times; each day
  // has only the periods of its own timing (a shorter Friday).
  const [{ data: templates }, { data: rules }] =
    campusId && selectedVersion
      ? await Promise.all([
          supabase
            .from('bell_template')
            .select('id, shift, is_default, bell_period(period_no, kind, start_time, end_time)')
            .eq('campus_id', campusId)
            .eq('shift', selectedVersion.shift),
          supabase
            .from('bell_calendar_rule')
            .select('shift, weekday, precedence, bell_template_id')
            .eq('campus_id', campusId)
            .not('weekday', 'is', null)
            .is('date_from', null),
        ])
      : [{ data: [] as never[] }, { data: [] as never[] }];
  const bell = (templates ?? []).find((t) => t.is_default);
  const teachingOf = <P extends { period_no: number | null; kind: string }>(t: { bell_period: P[] } | undefined) =>
    (t?.bell_period ?? []).filter((p) => p.kind === 'TEACHING' && p.period_no !== null);
  // A class that goes home early (Pre-primary) has only the periods up to its last one.
  const sectionLevel = (sections ?? []).find((s) => s.id === sectionId)?.class_level;
  const levelId = (sections ?? []).find((s) => s.id === sectionId)?.class_level_id;
  const { data: campusLevel } = campusId && levelId
    ? await supabase.from('campus_class_level').select('last_period').eq('campus_id', campusId).eq('class_level_id', levelId).maybeSingle()
    : { data: null };
  const lastPeriod = campusLevel ? campusLevel.last_period : ((Array.isArray(sectionLevel) ? sectionLevel[0] : sectionLevel)?.last_period ?? null);
  const timesOf = (t: { bell_period: { period_no: number | null; kind: string; start_time: string; end_time: string }[] } | undefined) =>
    teachingOf(t)
      .filter((p) => lastPeriod === null || (p.period_no as number) <= lastPeriod)
      .map((p) => ({ periodNo: p.period_no as number, start: p.start_time.slice(0, 5), end: p.end_time.slice(0, 5) }));
  const periodTimes = timesOf(bell);
  const days = lessonDays(campus?.working_days);
  const dayPeriods = bell && selectedVersion
    ? Object.fromEntries(
        days.map((d) => {
          const id = dayTemplateId(selectedVersion.shift, d, templates ?? [], rules ?? []);
          return [d, timesOf((templates ?? []).find((t) => t.id === id))];
        }),
      )
    : undefined;

  const { data: allSubjects } = await supabase
    .from('subject')
    .select('id, code, name_en')
    .eq('is_active', true)
    .order('name_en');
  const { data: rooms } = campusId
    ? await supabase
        .from('room')
        .select('id, code, name')
        .eq('campus_id', campusId)
        .eq('is_active', true)
        .order('code')
    : { data: [] as never[] };
  const staff = await teachingStaff(supabase);

  const { data: slots } =
    versionId && sectionId
      ? await supabase
          .from('timetable_slot')
          .select(
            'id, weekday, period_no, subject_id, staff_id, room_id, elective_bucket, parallel_group_id, subject:subject_id(code, name_en), room:room_id(code)',
          )
          .eq('timetable_version_id', versionId)
          .eq('section_id', sectionId)
      : { data: [] as never[] };

  // FR-F06: a warning is keyed by (version, room, weekday, period), not by
  // section — it applies to whichever section's slot happens to be
  // rendered in that room-cell.
  const { data: roomWarnings } = versionId
    ? await supabase
        .from('timetable_room_capacity_warning')
        .select('room_id, weekday, period_no, total_students, room_capacity')
        .eq('timetable_version_id', versionId)
    : { data: [] as never[] };

  // The editor offers this class's own subjects (and any already placed), not every subject in the school.
  const selected = (sections ?? []).find((s) => s.id === sectionId);
  const selectedLevelId = selected?.class_level_id;
  const { data: classSubjects } =
    selectedLevelId && campusId && sessionId
      ? await supabase.from('class_subject').select('subject_id').eq('campus_id', campusId).eq('session_id', sessionId).eq('class_level_id', selectedLevelId)
          .or(selected?.stream_id ? `stream_id.is.null,stream_id.eq.${selected.stream_id}` : 'stream_id.is.null')
      : { data: [] as never[] };
  const offered = new Set([...(classSubjects ?? []).map((c) => c.subject_id), ...(slots ?? []).map((s) => s.subject_id)]);
  const subjects = (allSubjects ?? []).filter((s) => offered.size === 0 || offered.has(s.id));

  // Where every teacher already is, across the whole timetable, a page at a time. Cut off at the
  // 1,000 rows one request hands back, the editor stopped warning about clashes for the lessons
  // that fell past them.
  const { data: busyRows } = versionId
    ? await allRows((from, to) =>
        supabase.from('timetable_slot').select('staff_id, section_id, weekday, period_no').eq('timetable_version_id', versionId).not('staff_id', 'is', null).order('id').range(from, to),
      )
    : { data: [] as never[] };

  const hasAfternoon = (allSections ?? []).some((s) => s.shift === 'AFTERNOON');
  const sectionLabel = (id: string) => sectionOptions.find((s) => s.id === id)?.label ?? 'another class';
  const sectionOptions = (sections ?? []).map((s) => ({
    id: s.id,
    shift: s.shift,
    label: `${(Array.isArray(s.class_level) ? s.class_level[0] : s.class_level)?.name_en ?? ''} ${s.name}`.trim(),
  }));

  // What "Fill automatically" needs; teachers are optional, the slots just stay unstaffed.
  const [{ count: timingCount }, { count: plannedCount }] = await Promise.all([
    campusId
      ? supabase.from('bell_template').select('id', { count: 'exact', head: true }).eq('campus_id', campusId).eq('is_default', true)
      : Promise.resolve({ count: 0 }),
    campusId && sessionId
      ? supabase.from('class_subject').select('id', { count: 'exact', head: true }).eq('campus_id', campusId).eq('session_id', sessionId).gt('weekly_periods', 0)
      : Promise.resolve({ count: 0 }),
  ]);
  const missing = [
    !timingCount && { href: '/academic-setup/bell-templates', label: 'School Timings' },
    !plannedCount && { href: '/academic-setup/curriculum', label: 'Subjects & Periods' },
  ].filter((m): m is { href: string; label: string } => !!m);

  const [{ data: issues, error: checkError }, { data: tallyRows }] = versionId
    ? await Promise.all([
        supabase.rpc('validate_timetable_version', { p_version_id: versionId }),
        supabase.from('v_scheduled_vs_required_periods').select('section_id, subject_code, required_periods, scheduled_periods').eq('timetable_version_id', versionId),
      ])
    : [{ data: [], error: null }, { data: [] }];
  const subjectName = new Map((allSubjects ?? []).map((s) => [s.code, s.name_en]));
  const tally = (tallyRows ?? []).map((t) => ({
    section_id: t.section_id ?? '',
    subject_code: t.subject_code ?? '',
    subject_name: subjectName.get(t.subject_code ?? '') ?? t.subject_code ?? '',
    required_periods: t.required_periods ?? 0,
    scheduled_periods: t.scheduled_periods ?? 0,
  }));
  const versionSectionIds = new Set(sectionOptions.map((s) => s.id));
  const shortfalls = tally.filter((t) => t.scheduled_periods < t.required_periods && versionSectionIds.has(t.section_id));

  const role = await currentRole(supabase);
  const canSetRules = ['super_admin', 'owner', 'principal'].includes(role);
  const { data: ruleRows } = campusId
    ? await supabase.from('timetable_constraint').select('key, int_value, is_enabled').eq('campus_id', campusId)
    : { data: [] as never[] };
  const rule = (k: string) => (ruleRows ?? []).find((r) => r.key === k);
  const maxPerDay = rule('max_periods_per_day')?.int_value ?? 7;
  const maxConsecutive = rule('max_consecutive_periods')?.int_value ?? 4;
  const flagIsolated = rule('flag_isolated_free_period')?.is_enabled ?? true;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Build timetable"
        description="Fill every class's week automatically, click any period to change it, then publish."
        className="print:hidden"
      />
      {campusId && sessionId && (
        <div className="print:hidden">
          <SetupChecklist campusId={campusId} sessionId={sessionId} />
        </div>
      )}
      {missing.length > 0 && (
        <p className="rounded-md border border-warning bg-warning-muted p-3 text-sm text-foreground print:hidden" data-testid="timetable-missing">
          Set up{' '}
          {missing.map((m, i) => (
            <span key={m.href}>
              {i > 0 && ' and '}
              <Link href={m.href} className="font-medium underline">
                {m.label}
              </Link>
            </span>
          ))}{' '}
          first. The timetable is made from them.
        </p>
      )}
      {!campusId || !sessionId ? (
        <p className="text-sm text-muted-foreground">No campus or current school year found. Set them up first.</p>
      ) : (
        <>
          {!versions || versions.length === 0 ? (
            <Card data-testid="start-timetable">
              <CardHeader>
                <CardTitle className="text-base">Start your timetable</CardTitle>
                <p className="text-sm text-muted-foreground">
                  This starts a draft only you can see. Fill it, check it, then publish it.
                </p>
              </CardHeader>
              <CardContent>
                <CreateVersionForm campusId={campusId} sessionId={sessionId} showShift={hasAfternoon} />
              </CardContent>
            </Card>
          ) : (
            <>
            <div className="space-y-6 print:hidden">
            {versionId && (
              <CheckPanel
                failed={!!checkError}
                versionId={versionId}
                issues={(issues ?? []) as CheckIssue[]}
                shortfalls={shortfalls}
                sections={sectionOptions}
                teachers={staff.map((t) => ({ id: t.user_id, label: t.full_name }))}
                rooms={(rooms ?? []).map((r) => ({ id: r.id, label: r.code }))}
              />
            )}
            <ClassTally rows={tally.filter((t) => t.section_id === sectionId)} />
            </div>
            <TimetableGrid
              toolbar={
                selectedVersion?.status === 'DRAFT' && sectionId ? (
                  <AutofillControls
                    versionId={versionId!}
                    sectionId={sectionId}
                    sections={sectionOptions.filter((s) => s.shift === selectedVersion.shift)}
                  />
                ) : null
              }
              versions={versions}
              selectedVersionId={versionId!}
              sections={(sections ?? []) as never[]}
              selectedSectionId={sectionId ?? null}
              subjects={subjects ?? []}
              rooms={rooms ?? []}
              staff={staff ?? []}
              slots={(slots ?? []) as unknown as SlotRow[]}
              roomWarnings={roomWarnings ?? []}
              isDraft={selectedVersion?.status === 'DRAFT'}
              periodTimes={periodTimes}
              days={days}
              dayPeriods={dayPeriods}
              busy={(busyRows ?? []).map((b) => ({ ...b, staff_id: b.staff_id!, label: sectionLabel(b.section_id) })) as BusyTeacher[]}
            />
            </>
          )}
          {versions && versions.length > 0 && (
            <details className="rounded-lg border bg-card p-4 print:hidden" data-testid="start-another-timetable">
              <summary className="cursor-pointer select-none text-sm font-medium">Start another timetable</summary>
              <div className="pt-4">
                <CreateVersionForm campusId={campusId} sessionId={sessionId} showShift={hasAfternoon} />
              </div>
            </details>
          )}
          <details className="rounded-lg border bg-card p-4 print:hidden">
            <summary className="cursor-pointer select-none text-sm font-medium">Advanced: warn when a teacher has too many periods</summary>
            <div className="space-y-3 pt-4 text-sm">
              <p data-testid="timetable-rules">
                You are warned when a teacher has more than {maxPerDay} periods a day or {maxConsecutive} in a row{flagIsolated ? ', or one free period between classes' : ''}.
              </p>
              {canSetRules && (
                <ActionForm
                  testId="timetable-rules-form"
                  submitLabel="Save limits"
                  action={saveTimetableRules}
                  resetOnSuccess={false}
                  fields={[
                    { name: 'campusId', label: 'Campus', type: 'hidden', defaultValue: campusId },
                    { name: 'maxPerDay', label: 'Most periods a day', type: 'number', required: true, defaultValue: String(maxPerDay) },
                    { name: 'maxConsecutive', label: 'Most periods in a row', type: 'number', required: true, defaultValue: String(maxConsecutive) },
                    {
                      name: 'flagIsolated',
                      label: 'Warn about one free period between classes',
                      type: 'select',
                      required: true,
                      defaultValue: flagIsolated ? 'yes' : 'no',
                      options: [
                        { value: 'yes', label: 'Yes' },
                        { value: 'no', label: 'No' },
                      ],
                    },
                  ]}
                />
              )}
            </div>
          </details>
        </>
      )}
    </div>
  );
}
