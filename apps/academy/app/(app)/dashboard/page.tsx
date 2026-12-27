import { Table, TableBody, TableCell, TableRow } from '@/components/ui/table';
import Link from '@/components/app-link';
import {
  ArrowRight,
  BadgeCheck,
  BookOpen,
  Bus,
  Cake,
  CalendarClock,
  ClipboardCheck,
  ClipboardList,
  GraduationCap,
  HandCoins,
  Home,
  LayoutGrid,
  MessageSquare,
  Receipt,
  UserCog,
  Users,
  Wallet,
} from 'lucide-react';
import { supabaseServer } from '@/lib/supabase/server';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader, Stat } from '@/components/ui/page-header';
import { canCollectFees, hasFeeAccess } from '@/lib/auth/fee-access';
import { Badge } from '@/components/ui/badge';
import { todayPk } from '@/lib/dates';
import { formatPkrCompact } from '@/lib/format-money';
import { loadSetupGuide, requiredSteps } from '@/lib/setup-guide';
import { pickActiveCampus, pickSessionForCampus } from '@/lib/campus-context';
import { TeacherDashboard } from './teacher-dashboard';
import { isPageHiddenFromRole } from '@/lib/navigation';
import { canOpenOutbox } from '@/lib/comm/outbox-roles';
import { buildInbox, inboxTotal } from '@/lib/approvals';
import { frameCampuses, loadFrame } from '@/lib/frame';

export const metadata = { title: 'Dashboard' };

type Summary = {
  students_active: number;
  students_total: number;
  staff_active: number;
  staff_total: number;
  families: number;
  classes: number;
  library_copies: number;
  transportees: number;
  birthdays_today: { id: string; name: string; gr: string }[];
  fee_month_paisa: number;
  fee_received_month_paisa: number;
  fee_received_today_paisa: number;
  fee_postings_today: number;
  receivable_paisa: number;
  bad_debt_month_paisa: number;
  bad_debt_total_paisa: number;
  salary_month_paisa: number;
  salary_last_month_paisa: number;
  salary_paid_month_paisa: number;
  salary_payable_paisa: number;
  expenses_today_paisa: number;
  expenses_month_paisa: number;
  shop_sales_month_paisa: number;
  messages_month: Partial<Record<'sms' | 'whatsapp' | 'email' | 'push', number>>;
  commitments_today: { name: string; gr: string; class: string | null; amount_paisa: number }[];
  receivable_by_month: { month: string; paisa: number }[];
};

const MONTH = new Intl.DateTimeFormat('en-PK', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export const dynamic = 'force-dynamic';

// Each role sees the first few its sidebar includes, so a librarian is not offered "Enter marks".
// `first` names the roles whose daily work the link is: for them it leads the list (audit UX-04:
// the list used to be the same six for everyone, in the same order).
const QUICK_LINKS: { href: string; label: string; icon: typeof Home; collectorsOnly?: boolean; first?: readonly string[] }[] = [
  { href: '/front-desk', label: 'Admit a student', icon: Home, first: ['admissions_officer', 'receptionist'] },
  { href: '/attendance/register', label: 'Mark attendance', icon: BadgeCheck, first: ['head_of_department'] },
  { href: '/fees/counter', label: 'Collect fees', icon: Wallet, collectorsOnly: true, first: ['accountant'] },
  { href: '/students', label: 'Find a student', icon: Users },
  { href: '/exams/marks', label: 'Enter marks', icon: GraduationCap, first: ['exam_controller', 'head_of_department'] },
  { href: '/library/circulation', label: 'Issue a book', icon: BookOpen, first: ['librarian'] },
  { href: '/transport/dashboard', label: 'Transport', icon: Bus, first: ['transport_manager'] },
  { href: '/expenses/vouchers', label: 'Record an expense', icon: Receipt, first: ['accountant'] },
  { href: '/staff', label: 'Staff', icon: UserCog, first: ['hr_manager'] },
  { href: '/fees/defaulters', label: 'Defaulters', icon: HandCoins, first: ['accountant'] },
  { href: '/leave', label: 'Staff leave', icon: CalendarClock, first: ['hr_manager'] },
  { href: '/admissions/enquiries', label: 'Enquiries', icon: ClipboardList, first: ['admissions_officer'] },
  { href: '/exams/datesheet', label: 'Exam schedule', icon: CalendarClock, first: ['exam_controller'] },
  // The shop and the hostel (audit HR-15). Last in the list, so a role that already had six keeps them.
  { href: '/inventory/sales', label: 'Sell at the counter', icon: Receipt, first: ['storekeeper'] },
  { href: '/inventory', label: 'Stores and stock', icon: LayoutGrid, first: ['storekeeper'] },
  { href: '/hostel/roll-call', label: 'Hostel roll call', icon: ClipboardCheck, first: ['hostel_warden'] },
  { href: '/hostel/gate-passes', label: 'Gate passes', icon: BadgeCheck, first: ['hostel_warden'] },
];

export default async function DashboardPage() {
  const supabase = await supabaseServer();
  const today = todayPk();

  // Fee figures are for the people who handle fees (the database returns nothing to anyone else, which
  // would read as "nothing outstanding"), so the card and the cash-counter link are theirs alone.
  const { data: verified } = await supabase.auth.getClaims();
  const role = verified?.claims.app_role;
  if ((role === 'class_teacher' || role === 'subject_teacher') && verified?.claims.sub) {
    return <TeacherDashboard userId={verified.claims.sub} />;
  }
  const showFees = hasFeeAccess(role);
  // Only the roles that run communication can read the outbox, so only they get its count.
  const showMessages = canOpenOutbox(role);
  const mine = (l: (typeof QUICK_LINKS)[number]) => (l.first?.includes(String(role)) ? 0 : 1);
  const quickLinks = QUICK_LINKS.filter((l) => (!l.collectorsOnly || canCollectFees(role)) && !isPageHiddenFromRole(l.href, role))
    .sort((a, b) => mine(a) - mine(b))
    .slice(0, 8);
  // A figure leads to the screen behind it, when that screen is in this person's menu.
  const open = (...hrefs: string[]) => hrefs.find((h) => !isPageHiddenFromRole(h, role));

  // RLS scopes every one of these to the caller's tenant and campuses, so the
  // dashboard needs no tenant filter of its own.
  // Today's marks are counted by the database. They used to be read as rows and counted here, and
  // the API hands back 1,000 rows at most, so a school that marked more than 1,000 students got a
  // percentage worked out from the first 1,000 only.
  const marksToday = () =>
    supabase.from('attendance_day').select('id, enrolment!inner(id)', { count: 'exact', head: true }).eq('attendance_date', today).is('enrolment.deleted_at', null);
  const [summary, sections, markedToday, presentToday, recentStudents, answer] = await Promise.all([
    supabase.rpc('dashboard_summary'),
    supabase.from('class_section').select('id', { count: 'exact', head: true }).eq('is_active', true).eq('is_current', true),
    marksToday(),
    marksToday().in('status', ['present', 'late', 'half_day']),
    // Preview: the newest admissions; the card links to the full list of students.
    supabase
      .from('student')
      .select('id, name_en, gr_number, created_at')
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(6),
    // Whether set-up is finished and what waits for this person's decision both come with the page
    // frame (lib/frame.ts), which has already asked.
    loadFrame(),
  ]);
  const frame = answer.kind === 'staff' ? answer.frame : null;
  // Null when nothing is ever routed to this person for a decision: then there is no tile.
  const inbox = buildInbox(frame?.inbox);
  const approvalsWaiting = inbox.length > 0 ? inboxTotal(inbox) : null;

  // A new school opened onto a page of zeros with nothing saying where to start. Until setup is
  // first finished, the dashboard leads with the next step.
  let nextStep: { title: string; why: string } | undefined;
  let stepsDone = 0;
  let stepsTotal = 0;
  if (['owner', 'principal', 'super_admin'].includes(String(role)) && frame?.tenant && !frame.tenant.setup_finished_at) {
    const [{ data: campuses }, { data: sessions }] = await Promise.all([
      frameCampuses(),
      supabase.from('academic_session').select('id, campus_id').eq('is_current', true),
    ]);
    const campus = await pickActiveCampus(campuses);
    const required = requiredSteps(await loadSetupGuide(supabase, campus?.id ?? null, pickSessionForCampus(sessions, campus?.id)?.id ?? null));
    nextStep = required.find((s) => !s.done);
    stepsDone = required.filter((s) => s.done).length;
    stepsTotal = required.length;
  }

  const marked = markedToday.count ?? 0;
  const presentish = presentToday.count ?? 0;
  const attendancePct = marked > 0 ? Math.round((presentish / marked) * 1000) / 10 : null;

  const sum = summary.data as Summary | null;
  const n = (v: number | undefined) => Number(v ?? 0);
  const receivedPct = n(sum?.fee_month_paisa) > 0 ? Math.round((n(sum?.fee_received_month_paisa) / n(sum?.fee_month_paisa)) * 100) : null;
  const cashIn = n(sum?.fee_received_month_paisa) + n(sum?.shop_sales_month_paisa);
  const cashOut = n(sum?.expenses_month_paisa) + n(sum?.salary_paid_month_paisa);
  const messages = sum?.messages_month ?? {};
  const yearStart = `${today.slice(0, 4)}-01-01`;

  const attendanceTone = attendancePct === null ? 'default' : attendancePct >= 90 ? 'success' : attendancePct >= 75 ? 'warning' : 'destructive';

  return (
    <>
      <PageHeader
        title="Dashboard"
        description={
          showFees
            ? 'Today at a glance — enrolment, fees, salaries, cash and messages.'
            : 'Today at a glance — enrolment, staffing and attendance.'
        }
      />

      {nextStep && (
        <Card className="mb-4 border-primary/40 bg-primary/5" data-testid="dashboard-setup-card">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="space-y-0.5">
              <p className="font-medium">Finish setting up your school</p>
              <p className="text-sm text-muted-foreground">
                {stepsDone} of {stepsTotal} steps done. Next: {nextStep.title}. {nextStep.why}
              </p>
            </div>
            <Button asChild>
              <Link href="/onboarding">
                Continue setup <ArrowRight className="ms-1 h-4 w-4" aria-hidden />
              </Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {quickLinks.length > 0 && (
        <section aria-labelledby="dashboard-tasks" className="mb-6 space-y-3" data-testid="dashboard-tasks">
          <h2 id="dashboard-tasks" className="text-sm font-semibold text-muted-foreground">
            What do you want to do?
          </h2>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {quickLinks.map(({ href, label, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                className="flex min-h-14 items-center gap-2 rounded-lg border bg-card p-3 text-sm font-medium shadow-sm transition-colors hover:border-primary hover:bg-primary/5"
              >
                <Icon className="h-5 w-5 shrink-0 text-primary" aria-hidden />
                <span className="flex-1">{label}</span>
                <ArrowRight className="hidden h-4 w-4 shrink-0 text-muted-foreground sm:block" aria-hidden />
              </Link>
            ))}
          </div>
        </section>
      )}

      <section aria-label="Key figures" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Active students" value={n(sum?.students_active)} icon={Users} hint={`Total students: ${n(sum?.students_total)}`} href={open('/students')} />
        <Stat label="Active staff" value={n(sum?.staff_active)} icon={UserCog} hint={`Total staff: ${n(sum?.staff_total)}`} href={open('/staff')} />
        <Stat label="Families" value={n(sum?.families)} icon={Home} hint="Linked by father's CNIC" href={open('/students/families')} />
        <Stat
          label="Attendance today"
          value={attendancePct === null ? '—' : `${attendancePct}%`}
          tone={attendanceTone}
          icon={BadgeCheck}
          hint={marked === 0 ? 'No registers marked yet' : `${presentish} of ${marked} marked present`}
          href={open('/dashboard/today', '/attendance/daily-report')}
        />
      </section>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <div className="grid content-start gap-4 sm:grid-cols-2 xl:col-span-2 xl:grid-cols-3">
          {approvalsWaiting !== null && (
            <Stat
              label="Waiting for your decision"
              value={approvalsWaiting}
              tone={approvalsWaiting > 0 ? 'warning' : 'default'}
              icon={ClipboardCheck}
              hint={approvalsWaiting > 0 ? 'Open the approvals inbox' : 'Nothing is waiting'}
              href="/approvals"
            />
          )}
          {showFees && (
            <>
              <Stat label="Fee this month" value={formatPkrCompact(n(sum?.fee_month_paisa))} icon={Wallet} hint={`Bad debts this month: ${formatPkrCompact(n(sum?.bad_debt_month_paisa))}`} href={open('/fees/challans')} />
              <Stat
                label="Received this month"
                value={formatPkrCompact(n(sum?.fee_received_month_paisa))}
                tone="success"
                icon={HandCoins}
                hint={receivedPct === null ? 'No challans this month' : `${receivedPct}% of this month's fee`}
                href={open('/fees/reports')}
              />
              <Stat label="Receivable" value={formatPkrCompact(n(sum?.receivable_paisa))} tone="warning" icon={Receipt} hint={`Written off so far: ${formatPkrCompact(n(sum?.bad_debt_total_paisa))}`} href={open('/fees/defaulters')} />
              <Stat label="Salary this month" value={formatPkrCompact(n(sum?.salary_month_paisa))} icon={UserCog} hint={`Last month: ${formatPkrCompact(n(sum?.salary_last_month_paisa))}`} href={open('/payroll/runs')} />
              <Stat label="Salary paid this month" value={formatPkrCompact(n(sum?.salary_paid_month_paisa))} icon={HandCoins} hint="Payroll runs marked paid" href={open('/payroll/runs')} />
              <Stat label="Salary payable" value={formatPkrCompact(n(sum?.salary_payable_paisa))} tone="warning" icon={Wallet} hint="Approved, not yet paid" href={open('/payroll/runs')} />
              <Stat label="Today's collection" value={formatPkrCompact(n(sum?.fee_received_today_paisa))} icon={HandCoins} hint={`${n(sum?.fee_postings_today)} payments today`} href={open('/fees/reports')} />
              <Stat label="Today's expenses" value={formatPkrCompact(n(sum?.expenses_today_paisa))} icon={Receipt} hint={`This month: ${formatPkrCompact(n(sum?.expenses_month_paisa))}`} href={open('/expenses/vouchers')} />
            </>
          )}
          <Stat
            label="Birthdays today"
            value={sum?.birthdays_today.length ?? 0}
            icon={Cake}
            hint={(sum?.birthdays_today ?? []).slice(0, 3).map((b) => b.name).join(', ') || 'No birthdays today'}
          />
          <Stat label="Classes" value={n(sum?.classes)} icon={LayoutGrid} hint={`${sections.count ?? 0} sections`} href={open('/academic-setup/classes-sections')} />
          <Stat label="Library books" value={n(sum?.library_copies)} icon={BookOpen} hint="Copies on the shelves and issued" href={open('/library/copies')} />
          <Stat label="Transport" value={n(sum?.transportees)} icon={Bus} hint="Students using school transport" href={open('/transport/dashboard')} />
        </div>

        <div className="grid content-start gap-4">
          {showMessages && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <MessageSquare className="h-4 w-4 text-primary" aria-hidden />
                  Messages this month
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-3 gap-2 text-center">
                {(['sms', 'whatsapp', 'email'] as const).map((c) => (
                  <div key={c} className="rounded-md border p-2">
                    <p className="tabular text-xl font-semibold">{messages[c] ?? 0}</p>
                    <p className="text-xs text-muted-foreground">{c === 'sms' ? 'SMS' : c === 'whatsapp' ? 'WhatsApp' : 'Email'}</p>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {showFees && (
            <Card>
              <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
                <CardTitle className="text-base">Today&apos;s fee commitments</CardTitle>
                <Button asChild variant="ghost" size="sm">
                  <Link href="/fees/commitments">
                    View all
                    <ArrowRight className="ms-1.5 h-3.5 w-3.5" />
                  </Link>
                </Button>
              </CardHeader>
              <CardContent>
                {(sum?.commitments_today.length ?? 0) === 0 ? (
                  <p className="text-sm text-muted-foreground">No promises fall due today.</p>
                ) : (
                  <ul className="divide-y text-sm">
                    {sum!.commitments_today.slice(0, 10).map((c, i) => (
                      <li key={`${c.gr}-${i}`}>
                        {/* The promise is the student's: the row opens them, found by GR number. */}
                        <Link
                          href={`/students?by=gr&q=${encodeURIComponent(c.gr)}`}
                          className="-mx-2 flex items-center justify-between gap-3 rounded-md px-2 py-1.5 hover:bg-muted/60"
                          data-testid="commitment-due-today"
                        >
                          <span className="min-w-0 truncate">
                            <span className="tabular text-muted-foreground">{c.gr}</span> {c.name}
                            {c.class ? <span className="text-muted-foreground"> · {c.class}</span> : null}
                          </span>
                          <span className="tabular shrink-0 font-medium">{formatPkrCompact(c.amount_paisa)}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
                {(sum?.commitments_today.length ?? 0) > 0 && (
                  <p className="mt-2 text-xs text-muted-foreground">{sum!.commitments_today.length} promises due today</p>
                )}
              </CardContent>
            </Card>
          )}

          {showFees && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Fee receivable by month</CardTitle>
              </CardHeader>
              <CardContent>
                {(sum?.receivable_by_month.length ?? 0) === 0 ? (
                  <p className="text-sm text-muted-foreground">No unpaid challans.</p>
                ) : (
                  <Table>
                    <TableBody>
                      {sum!.receivable_by_month.map((r) => (
                        <TableRow key={r.month} className="last:border-0">
                          <TableCell>{r.month < yearStart ? 'Previous balance' : MONTH.format(new Date(r.month))}</TableCell>
                          <TableCell className="tabular text-end font-medium">{formatPkrCompact(r.paisa)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
                <p className="mt-2 text-xs text-muted-foreground">Unpaid and part-paid challans by billing month.</p>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      {showFees && (
        <Card className="mt-4">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Cash in / out this month</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-3">
            <div>
              <p className="text-sm text-muted-foreground">Cash in</p>
              <p className="tabular text-2xl font-semibold text-success">{formatPkrCompact(cashIn)}</p>
              <p className="text-xs text-muted-foreground">
                Fees {formatPkrCompact(n(sum?.fee_received_month_paisa))} · Shop {formatPkrCompact(n(sum?.shop_sales_month_paisa))}
              </p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Cash out</p>
              <p className="tabular text-2xl font-semibold text-destructive">{formatPkrCompact(cashOut)}</p>
              <p className="text-xs text-muted-foreground">
                Expenses {formatPkrCompact(n(sum?.expenses_month_paisa))} · Salaries {formatPkrCompact(n(sum?.salary_paid_month_paisa))}
              </p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Net</p>
              <p className="tabular text-2xl font-semibold">{formatPkrCompact(cashIn - cashOut)}</p>
              <p className="text-xs text-muted-foreground">Cash in minus cash out</p>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-3">
        <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
          <CardTitle className="text-base">Recently added students</CardTitle>
          <Button asChild variant="ghost" size="sm">
            <Link href="/students">
              All students
              <ArrowRight className="ms-1.5 h-3.5 w-3.5" />
            </Link>
          </Button>
        </CardHeader>
        <CardContent>
          {(recentStudents.data?.length ?? 0) === 0 ? (
            <EmptyState
              icon={ClipboardList}
              title="No students yet"
              description="Admit your first student, or bring your existing register in with a bulk import."
              className="border-0 py-8"
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <Button asChild size="sm">
                    <Link href="/students/import">Bulk import</Link>
                  </Button>
                  <Button asChild size="sm" variant="outline">
                    <Link href="/admissions/enquiries">Admissions</Link>
                  </Button>
                </div>
              }
            />
          ) : (
            <ul className="divide-y">
              {recentStudents.data!.map((s) => (
                <li key={s.id}>
                  <Link
                    href={`/students/${s.id}`}
                    className="-mx-2 flex items-center gap-3 rounded-md px-2 py-2.5 transition-colors hover:bg-muted"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground">
                      {(s.name_en ?? '?').slice(0, 1).toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{s.name_en}</span>
                    <Badge variant="outline" className="tabular shrink-0 font-mono">
                      {s.gr_number}
                    </Badge>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      </div>

      <p className="mt-6 flex items-center gap-1.5 text-xs text-muted-foreground">
        <CalendarClock className="h-3.5 w-3.5" aria-hidden />
        Figures reflect the campuses your account can see.
      </p>
    </>
  );
}
