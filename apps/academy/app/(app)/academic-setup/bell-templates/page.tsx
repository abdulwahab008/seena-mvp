import { supabaseServer } from '@/lib/supabase/server';
import { PageHeader } from '@/components/ui/page-header';
import { CreateBellTemplateForm, StandardTimingsCard } from './create-bell-template-form';
import { BellTemplateList, type BellTemplateRow } from './bell-template-list';
import { SHIFT_LABELS } from './labels';
import { RamadanOverrides, type DateRangeRuleRow } from './ramadan-overrides';
import { pickActiveCampus } from '@/lib/campus-context';
import { lessonDays, schoolDays } from '@/lib/school-days';
import { SchoolDaysForm } from './school-days-form';
import { SetupChecklist } from '../timetable/setup-checklist';

export const metadata = { title: 'School timings' };

const SHIFTS = ['MORNING', 'AFTERNOON'] as const;

export default async function BellTemplatesPage() {
  const supabase = await supabaseServer();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  const [{ data: campuses }, { data: appUser }] = await Promise.all([
    supabase.from('campus').select('id, working_days').eq('status', 'active').order('code'),
    supabase.from('app_user').select('app_role').eq('user_id', user!.id).single(),
  ]);
  // Mirrors replace_bell_template()'s roles.
  const canEdit = ['super_admin', 'owner', 'principal'].includes(appUser?.app_role ?? '');
  const campus = await pickActiveCampus(campuses);
  const campusId = campus?.id;

  const { data: templates } = campusId
    ? await supabase
        .from('bell_template')
        .select('id, shift, code, name, is_default, is_locked, bell_period(id, segment_ordinal, period_no, kind, start_time, end_time)')
        .eq('campus_id', campusId)
        .order('shift')
        .order('code')
    : { data: [] as never[] };

  const { data: rules } = campusId
    ? await supabase
        .from('bell_calendar_rule')
        .select('id, shift, weekday, date_from, date_to, precedence, note, bell_template_id, bell_template(code, name)')
        .eq('campus_id', campusId)
        .order('shift')
        .order('weekday')
    : { data: [] as never[] };

  const { data: currentSession } = campusId
    ? await supabase.from('academic_session').select('id').or(`campus_id.eq.${campusId},campus_id.is.null`).eq('is_current', true).order('campus_id', { nullsFirst: false }).limit(1).maybeSingle()
    : { data: null };

  const { data: sectionShifts } = campusId
    ? await supabase.from('class_section').select('shift').eq('campus_id', campusId).eq('is_active', true)
    : { data: [] as never[] };

  const rows = (templates ?? []) as unknown as BellTemplateRow[];
  // A rule with a date_from is a date-range (Ramadan) rule; the rest pick a weekday's timing ("Use on").
  const allRules = (rules ?? []) as unknown as (Omit<DateRangeRuleRow, 'date_from'> & { date_from: string | null; bell_template_id: string })[];
  const dayRules = allRules
    .filter((r) => r.date_from === null && r.weekday !== null)
    .map((r) => ({ bell_template_id: r.bell_template_id, weekday: r.weekday!, shift: r.shift }));
  const dateRuleRows = allRules.filter((r) => r.date_from !== null) as DateRangeRuleRow[];
  // Only shifts the campus actually runs: a morning-only school was told forever that its
  // afternoon shift had no bell timings.
  const shiftsInUse = new Set((sectionShifts ?? []).map((r) => r.shift));
  const shiftsWithoutDefault = SHIFTS.filter(
    (s) => (shiftsInUse.size === 0 ? s === 'MORNING' : shiftsInUse.has(s)) && !rows.some((t) => t.shift === s && t.is_default),
  );

  const summaryClass = 'cursor-pointer select-none text-sm font-medium';

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader
        title="School timings"
        description="Set when each period and break starts and ends. The timetable and attendance use these times."
      />
      {campusId && currentSession && <SetupChecklist campusId={campusId} sessionId={currentSession.id} />}
      {campusId && <SchoolDaysForm campusId={campusId} days={schoolDays(campus?.working_days)} canEdit={canEdit} />}
      {!campusId ? (
        <p className="text-sm text-muted-foreground">No branch found. Add one on the Branches page.</p>
      ) : rows.length === 0 ? (
        <>
          {canEdit && <StandardTimingsCard campusId={campusId} afternoon={shiftsInUse.has('AFTERNOON')} />}
          <details className="rounded-lg border bg-card p-4" data-testid="custom-timing">
            <summary className={summaryClass}>Or set your own timings</summary>
            <div className="pt-4">
              <CreateBellTemplateForm campusId={campusId} makeDefault />
            </div>
          </details>
        </>
      ) : (
        <>
          {shiftsWithoutDefault.length > 0 && (
            <p data-testid="no-default-banner" className="rounded-md border border-amber-400 bg-amber-50 p-3 text-sm text-amber-900">
              Choose a main timing for the {shiftsWithoutDefault.map((s) => SHIFT_LABELS[s]).join(' and ')} shift: click
              &ldquo;Make main timing&rdquo; on one below. The timetable needs it.
            </p>
          )}
          <BellTemplateList templates={rows} campusId={campusId} canEdit={canEdit} days={lessonDays(campus?.working_days)} dayRules={dayRules} />
          <details className="rounded-lg border bg-card p-4" data-testid="custom-timing">
            <summary className={summaryClass}>Add another timing, for example a shorter Friday (then pick its days with &ldquo;Use on&rdquo;)</summary>
            <div className="space-y-6 pt-4">
              {canEdit && <StandardTimingsCard campusId={campusId} first={false} defaultShifts={shiftsWithoutDefault} afternoon={shiftsInUse.has('AFTERNOON')} />}
              <div className="space-y-3 border-t pt-4">
                <h3 className="font-semibold">Or set your own</h3>
                <CreateBellTemplateForm campusId={campusId} makeDefault={shiftsWithoutDefault.includes('MORNING')} />
              </div>
            </div>
          </details>
          <details className="rounded-lg border bg-card p-4" data-testid="special-days">
            <summary className={summaryClass}>Ramadan and other date ranges</summary>
            <div className="space-y-6 pt-4">
              <RamadanOverrides campusId={campusId} templates={rows} rules={dateRuleRows} />
            </div>
          </details>
        </>
      )}
    </div>
  );
}
