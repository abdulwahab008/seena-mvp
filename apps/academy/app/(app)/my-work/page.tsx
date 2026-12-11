import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { getCurrentActor } from '@/lib/hr/current-role';
import { formatDatePk, formatTimePk, todayPk } from '@/lib/dates';
import { isoWeekOf } from '@/lib/reports/teacher-workload';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';

export const metadata = { title: 'My work' };

export const dynamic = 'force-dynamic';

const TEACHING = ['class_teacher', 'subject_teacher', 'head_of_department'];
const STATUS: Record<string, { label: string; variant: 'success' | 'warning' | 'destructive' | 'info' | 'outline' }> = {
  present: { label: 'Present', variant: 'success' },
  late: { label: 'Late', variant: 'warning' },
  absent: { label: 'Absent', variant: 'destructive' },
  on_leave: { label: 'On leave', variant: 'info' },
  half_day: { label: 'Half day', variant: 'outline' },
};
const NOTICE: Record<string, string> = {
  warning: 'Warning',
  show_cause: 'Show-cause notice',
  inquiry: 'Inquiry',
  suspension: 'Suspension',
  termination: 'Termination',
  reinstatement: 'Reinstated',
};
const APPRAISAL: Record<string, string> = { released: 'Ready for you to read', awaiting_acknowledgement: 'Waiting for HR', final: 'Closed' };

export default async function MyWorkPage() {
  const actor = await getCurrentActor();
  const supabase = await supabaseServer();
  const { data: me } = actor ? await supabase.from('staff').select('id, full_name').eq('user_id', actor.userId).maybeSingle() : { data: null };

  if (!me) {
    return (
      <>
        <PageHeader title="My work" description="Your attendance, appraisal and training in one place." />
        <EmptyState
          title="Your login isn't connected to a staff record yet"
          description="Ask HR or the principal to link your login to your staff record under Staff. This page fills in as soon as it is linked."
        />
      </>
    );
  }

  const today = todayPk();
  const monthStart = `${today.slice(0, 8)}01`;
  const week = isoWeekOf(today);
  const year = Number(today.slice(0, 4));
  const teaches = TEACHING.includes(actor!.role);

  const [{ data: attendance }, { data: appraisals }, { data: training }, weekRes, { data: notices }] = await Promise.all([
    supabase.from('staff_attendance').select('att_date, status, first_punch_at, last_punch_at').eq('staff_id', me.id).gte('att_date', monthStart).order('att_date', { ascending: false }),
    supabase.from('appraisal').select('id, status, total_score, released_at').eq('staff_id', me.id).order('created_at', { ascending: false }),
    supabase.from('training_attendance').select('training_program(title, held_on, hours)').eq('staff_id', me.id),
    teaches ? supabase.rpc('get_my_teaching_week', { p_iso_week: week }) : Promise.resolve({ data: null }),
    supabase.from('staff_disciplinary').select('id, action_type, issued_on, description, response_due_on, outcome, supersedes_id').eq('staff_id', me.id).order('issued_on', { ascending: false }),
  ]);
  const replacedBy = new Map((notices ?? []).filter((n) => n.supersedes_id).map((n) => [n.supersedes_id!, n]));
  const myNotices = (notices ?? []).filter((n) => !n.supersedes_id).map((n) => ({ ...n, latest: replacedBy.get(n.id) }));

  const count = (s: string) => (attendance ?? []).filter((a) => a.status === s).length;
  const sessions = (training ?? [])
    .map((t) => (Array.isArray(t.training_program) ? t.training_program[0] : t.training_program))
    .filter((p): p is { title: string; held_on: string; hours: number } => !!p && p.held_on.startsWith(String(year)))
    .sort((a, b) => b.held_on.localeCompare(a.held_on));
  const hours = sessions.reduce((n, p) => n + Number(p.hours), 0);
  const myWeek = weekRes.data?.[0];

  return (
    <>
      <PageHeader title="My work" description={`${me.full_name}: your attendance, ${teaches ? 'teaching load, ' : ''}appraisal and training in one place.`} />

      <div className="space-y-6">
        <section className="rounded-lg border bg-card" data-testid="my-attendance">
          <div className="border-b px-5 py-3">
            <h2 className="font-semibold">My attendance this month</h2>
          </div>
          <div className="grid grid-cols-2 gap-3 p-5 sm:grid-cols-4">
            <Stat label="Present" value={count('present') + count('half_day')} />
            <Stat label="Late" value={count('late')} tone={count('late') > 0 ? 'warning' : undefined} />
            <Stat label="Absent" value={count('absent')} tone={count('absent') > 0 ? 'destructive' : undefined} />
            <Stat label="On leave" value={count('on_leave')} />
          </div>
          {(attendance ?? []).length === 0 ? (
            <p className="px-5 pb-5 text-sm text-muted-foreground">Nothing recorded yet this month.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-y">
                  <th scope="col" className="px-5 py-2 font-medium">Date</th>
                  <th scope="col" className="px-3 py-2 font-medium">Arrived</th>
                  <th scope="col" className="px-3 py-2 font-medium">Left</th>
                  <th scope="col" className="px-5 py-2 text-right font-medium">Marked as</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(attendance ?? []).slice(0, 10).map((a) => (
                  <tr key={a.att_date}>
                    <td className="px-5 py-2.5">{formatDatePk(a.att_date)}</td>
                    <td className="px-3 py-2.5 tabular-nums">{a.first_punch_at ? formatTimePk(a.first_punch_at) : '—'}</td>
                    <td className="px-3 py-2.5 tabular-nums">{a.last_punch_at && a.last_punch_at !== a.first_punch_at ? formatTimePk(a.last_punch_at) : '—'}</td>
                    <td className="px-5 py-2.5 text-right">
                      <Badge variant={STATUS[a.status]?.variant ?? 'outline'}>{STATUS[a.status]?.label ?? a.status}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        {teaches && (
          <section className="rounded-lg border bg-card p-5" data-testid="my-week">
            <h2 className="mb-3 font-semibold">My periods this week</h2>
            {myWeek ? (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Stat label="In my contract" value={myWeek.contracted_periods ?? '—'} />
                  <Stat
                    label="On my timetable"
                    value={myWeek.timetabled_periods}
                    tone={myWeek.contracted_periods != null && myWeek.timetabled_periods > myWeek.contracted_periods ? 'warning' : undefined}
                  />
                  <Stat label="Taught so far" value={myWeek.delivered_periods} />
                  <Stat label="Covered for others" value={myWeek.substituted_periods} />
                </div>
                <p className="mt-3 text-xs text-muted-foreground">Updated every night. Talk to the principal if the numbers look wrong.</p>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">No periods on the published timetable for you this week.</p>
            )}
          </section>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          <section className="rounded-lg border bg-card p-5" data-testid="my-appraisal">
            <h2 className="mb-3 font-semibold">My appraisal</h2>
            {(appraisals ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing yet. You will see your appraisal here once the principal has rated you and shared it.</p>
            ) : (
              <ul className="divide-y rounded-md border">
                {(appraisals ?? []).map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-2 px-3 py-2.5 text-sm">
                    <Link href={`/staff/appraisals/${a.id}`} className="font-medium text-primary hover:underline">
                      Appraisal{a.released_at ? ` of ${formatDatePk(a.released_at.slice(0, 10))}` : ''}
                      {a.total_score !== null && ` · ${Number(a.total_score).toFixed(0)}/100`}
                    </Link>
                    <Badge variant={a.status === 'released' ? 'warning' : a.status === 'final' ? 'success' : 'outline'}>{APPRAISAL[a.status] ?? a.status}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-lg border bg-card p-5" data-testid="my-training">
            <h2 className="mb-3 font-semibold">My training in {year}</h2>
            <p className="mb-3 text-3xl font-semibold tabular-nums">
              {hours} <span className="text-base font-normal text-muted-foreground">hours</span>
            </p>
            {sessions.length === 0 ? (
              <p className="text-sm text-muted-foreground">No training recorded for you this year.</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {sessions.map((p) => (
                  <li key={`${p.title}-${p.held_on}`} className="flex justify-between gap-2">
                    <span>{p.title}</span>
                    <span className="text-muted-foreground">
                      {formatDatePk(p.held_on)} · {Number(p.hours)} h
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {myNotices.length > 0 && (
          <section className="rounded-lg border bg-card p-5" data-testid="my-notices">
            <h2 className="mb-1 font-semibold">Notices from the school</h2>
            <p className="mb-3 text-sm text-muted-foreground">Only you, HR, the owner and the person who raised them can see these. If a reply is asked for, give it to HR by the date shown.</p>
            <ul className="divide-y rounded-md border">
              {myNotices.map((n) => (
                <li key={n.id} className="space-y-1 px-3 py-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{NOTICE[n.action_type] ?? n.action_type}</span>
                    <span className="text-xs text-muted-foreground">{formatDatePk(n.issued_on)}</span>
                  </div>
                  <p className="text-muted-foreground">{n.description}</p>
                  {n.latest?.outcome ? (
                    <p>Outcome: {n.latest.outcome}</p>
                  ) : n.response_due_on ? (
                    <p className="text-warning">Reply to HR by {formatDatePk(n.response_due_on)}</p>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        )}

        <p className="text-sm text-muted-foreground">
          Need time off? <Link href="/leave" className="text-primary hover:underline">Apply for leave</Link>.
        </p>
      </div>
    </>
  );
}

function Stat({ label, value, tone }: { label: string; value: number | string; tone?: 'warning' | 'destructive' }) {
  return (
    <div className="rounded-md border px-3 py-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn('text-2xl font-semibold tabular-nums', tone === 'warning' && 'text-warning', tone === 'destructive' && 'text-destructive')}>{value}</p>
    </div>
  );
}
