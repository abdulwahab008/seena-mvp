import { NoChild } from '../no-child';
import { childHref, pickChildFromAddress } from '@/lib/portal/children';
import { rememberedChildId } from '@/lib/portal/children-server';
import { RememberChild } from '@/components/portal/remember-child';
import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { todayPk } from '@/lib/dates';
import { getLang } from '@/lib/i18n/server';
import { localeFor, t, tCode } from '@/lib/i18n/messages';
import { portalTitle } from '@/lib/portal/page-title';

export const generateMetadata = portalTitle('nav.attendance');

/**
 * FR-N03: Child attendance view for parents/guardians.
 *
 * Allows parents with one or more children to view daily attendance, monthly summary,
 * and overall session attendance percentage.
 */

type SearchParams = {
  child?: string;
  /** The name older links used; still read. */
  enrolment?: string;
  month?: string; // YYYY-MM format
};

type Child = {
  enrolmentId: string;
  studentId: string;
  studentName: string;
  sectionLabel: string;
};

type AttendanceRecord = {
  id: string;
  attendance_date: string;
  status: 'present' | 'absent' | 'late' | 'half_day' | 'excused';
  arrival_time: string | null;
  departure_time: string | null;
  corrected: boolean;
};

const STATUS_CONFIG: Record<
  string,
  { badgeClass: string; dotClass: string }
> = {
  present: {
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-800',
    dotClass: 'bg-emerald-500',
  },
  absent: {
    badgeClass: 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-400 dark:border-rose-800',
    dotClass: 'bg-rose-500',
  },
  late: {
    badgeClass: 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-400 dark:border-amber-800',
    dotClass: 'bg-amber-500',
  },
  half_day: {
    badgeClass: 'bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-950/40 dark:text-orange-400 dark:border-orange-800',
    dotClass: 'bg-orange-500',
  },
  excused: {
    badgeClass: 'bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-400 dark:border-sky-800',
    dotClass: 'bg-sky-500',
  },
};

export default async function PortalAttendancePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const lang = await getLang();
  const supabase = await supabaseServer();

  // 1. Fetch children for the signed-in guardian
  const { data: enrolments } = await supabase
    .from('enrolment')
    .select('id, student_id, student:student_id(id, name_en), class_section:section_id(name, class_level(name_en))')
    .eq('status', 'active')
    .eq('is_current', true);

  const children: Child[] = (enrolments ?? [])
    .map((e) => {
      const student = Array.isArray(e.student) ? e.student[0] : e.student;
      const section = Array.isArray(e.class_section) ? e.class_section[0] : e.class_section;
      const level = section ? (Array.isArray(section.class_level) ? section.class_level[0] : section.class_level) : null;
      if (!student || !section) return null;
      return {
        enrolmentId: e.id,
        studentId: student.id,
        studentName: student.name_en,
        sectionLabel: `${level?.name_en ?? ''} · ${section.name}`,
      };
    })
    .filter((c): c is Child => !!c);

  const child = pickChildFromAddress(children, params, { studentId: (c) => c.studentId, enrolmentId: (c) => c.enrolmentId }, await rememberedChildId());

  // 2. Determine target month (defaults to current month or latest available attendance)
  // Pakistan's month, not the server's: on the 1st before 05:00 PKT a UTC clock still shows last month.
  const defaultYearMonth = todayPk().slice(0, 7);
  const selectedMonth = params.month ?? defaultYearMonth;

  const [yearStr, monthStr] = selectedMonth.split('-');
  const year = parseInt(yearStr || '', 10) || Number(defaultYearMonth.slice(0, 4));
  const month = parseInt(monthStr || '', 10) || Number(defaultYearMonth.slice(5, 7));

  const monthStart = `${year}-${String(month).padStart(2, '0')}-01`;
  const nextMonthDate = new Date(year, month, 1);
  const nextMonthYear = nextMonthDate.getFullYear();
  const nextMonthNum = nextMonthDate.getMonth() + 1;
  const monthEnd = `${nextMonthYear}-${String(nextMonthNum).padStart(2, '0')}-01`;

  // 3. Fetch attendance for the selected child for the whole session and for this month
  let records: AttendanceRecord[] = [];
  let allSessionRecords: AttendanceRecord[] = [];

  if (child) {
    const { data: monthData } = await supabase
      .from('attendance_day')
      .select('id, attendance_date, status, arrival_time, departure_time, corrected')
      .eq('enrolment_id', child.enrolmentId)
      .gte('attendance_date', monthStart)
      .lt('attendance_date', monthEnd)
      .order('attendance_date', { ascending: false });

    records = (monthData ?? []) as AttendanceRecord[];

    const { data: sessionData } = await supabase
      .from('attendance_day')
      .select('id, attendance_date, status, arrival_time, departure_time, corrected')
      .eq('enrolment_id', child.enrolmentId);

    allSessionRecords = (sessionData ?? []) as AttendanceRecord[];
  }

  // Calculate statistics for selected month
  const monthTotal = records.length;
  const monthPresent = records.filter((r) => r.status === 'present').length;
  const monthAbsent = records.filter((r) => r.status === 'absent').length;
  const monthLate = records.filter((r) => r.status === 'late').length;
  const monthHalfDay = records.filter((r) => r.status === 'half_day').length;
  const monthExcused = records.filter((r) => r.status === 'excused').length;

  const monthPct = monthTotal > 0 ? Math.round(((monthPresent + monthLate * 0.8 + monthHalfDay * 0.5) / monthTotal) * 100) : 0;

  // Calculate overall session statistics
  const sessionTotal = allSessionRecords.length;
  const sessionPresent = allSessionRecords.filter((r) => r.status === 'present').length;
  const sessionLate = allSessionRecords.filter((r) => r.status === 'late').length;
  const sessionHalfDay = allSessionRecords.filter((r) => r.status === 'half_day').length;
  const sessionPct = sessionTotal > 0 ? Math.round(((sessionPresent + sessionLate * 0.8 + sessionHalfDay * 0.5) / sessionTotal) * 100) : 0;

  // Month navigation helpers
  const prevMonthDate = new Date(year, month - 2, 1);
  const prevMonthParam = `${prevMonthDate.getFullYear()}-${String(prevMonthDate.getMonth() + 1).padStart(2, '0')}`;
  const nextMonthParam = `${nextMonthDate.getFullYear()}-${String(nextMonthDate.getMonth() + 1).padStart(2, '0')}`;
  const monthDisplayName = new Date(year, month - 1, 1).toLocaleString(localeFor(lang), { month: 'long', year: 'numeric' });

  return (
    <div className="space-y-6" data-testid="portal-attendance-page">
      <RememberChild studentId={child?.studentId} />
      <div>
        <h2 className="text-xl font-semibold tracking-tight">{t(lang, 'att.title')}</h2>
        <p className="text-sm text-muted-foreground">{t(lang, 'att.intro')}</p>
      </div>

      {children.length === 0 ? (
        <NoChild testId="portal-attendance-empty" />
      ) : (
        <>
          {/* Multi-child switcher */}
          {children.length > 1 && (
            <div className="flex flex-wrap gap-2" data-testid="attendance-child-selector">
              {children.map((c) => (
                <Link
                  key={c.enrolmentId}
                  href={childHref('/portal/attendance', c.studentId, { month: selectedMonth })}
                  data-testid={`attendance-child-${c.studentName}`}
                  className={`rounded-full border px-3 py-1 text-sm transition-colors ${
                    c.enrolmentId === child?.enrolmentId
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:bg-muted'
                  }`}
                >
                  {t(lang, 'common.childWithClass', { name: c.studentName, class: c.sectionLabel })}
                </Link>
              ))}
            </div>
          )}

          {/* Month Navigator */}
          <div className="flex items-center justify-between rounded-lg border bg-card p-3">
            <Link
              href={childHref('/portal/attendance', child?.studentId, { month: prevMonthParam })}
              className="rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-muted transition-colors"
              data-testid="attendance-prev-month"
            >
              {t(lang, 'att.prevMonth')}
            </Link>
            <span className="font-semibold text-sm" data-testid="attendance-current-month-label">
              {monthDisplayName}
            </span>
            <Link
              href={childHref('/portal/attendance', child?.studentId, { month: nextMonthParam })}
              className="rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-muted transition-colors"
              data-testid="attendance-next-month"
            >
              {t(lang, 'att.nextMonth')}
            </Link>
          </div>

          {/* Key KPI Statistics */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Card className="p-4 shadow-sm border-muted">
              <div className="text-xs font-medium text-muted-foreground">{t(lang, 'att.session')}</div>
              <div className="mt-1 text-2xl font-bold" data-testid="attendance-session-pct">
                {sessionPct}%
              </div>
              <div className="text-xs text-muted-foreground mt-0.5">
                {t(lang, 'att.daysOf', { present: String(sessionPresent), total: String(sessionTotal) })}
              </div>
            </Card>

            <Card className="p-4 shadow-sm border-muted">
              <div className="text-xs font-medium text-muted-foreground">{t(lang, 'att.monthPresent')}</div>
              <div className="mt-1 text-2xl font-bold text-emerald-600 dark:text-emerald-400" data-testid="attendance-month-present">
                {monthPresent}
              </div>
              <div className="text-xs text-muted-foreground mt-0.5">{t(lang, 'att.ofWorkingDays', { total: String(monthTotal) })}</div>
            </Card>

            <Card className="p-4 shadow-sm border-muted">
              <div className="text-xs font-medium text-muted-foreground">{t(lang, 'att.monthAbsent')}</div>
              <div className="mt-1 text-2xl font-bold text-rose-600 dark:text-rose-400" data-testid="attendance-month-absent">
                {monthAbsent}
              </div>
              <div className="text-xs text-muted-foreground mt-0.5">{t(lang, 'att.unexcused')}</div>
            </Card>

            <Card className="p-4 shadow-sm border-muted">
              <div className="text-xs font-medium text-muted-foreground">{t(lang, 'att.lateExcused')}</div>
              <div className="mt-1 text-2xl font-bold text-amber-600 dark:text-amber-400" data-testid="attendance-month-late">
                {monthLate + monthExcused}
              </div>
              <div className="text-xs text-muted-foreground mt-0.5">
                {t(lang, 'att.lateExcusedCount', { late: String(monthLate), excused: String(monthExcused) })}
              </div>
            </Card>
          </div>

          {/* Daily Records List */}
          <Card className="shadow-sm border-muted">
            <CardHeader className="pb-3 border-b">
              <CardTitle className="text-base font-semibold">{t(lang, 'att.log')}</CardTitle>
            </CardHeader>
            <CardContent className="pt-4">
              {records.length === 0 ? (
                <div className="py-8 text-center text-sm text-muted-foreground" data-testid="attendance-no-records">
                  {t(lang, 'att.none', { month: monthDisplayName })}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm" data-testid="attendance-records-table">
                    <thead>
                      <tr className="border-b text-start text-xs font-medium text-muted-foreground">
                        <th scope="col" className="pb-2 text-start">{t(lang, 'att.col.date')}</th>
                        <th scope="col" className="pb-2 text-start">{t(lang, 'att.col.day')}</th>
                        <th scope="col" className="pb-2 text-start">{t(lang, 'att.col.status')}</th>
                        <th scope="col" className="pb-2 text-end">{t(lang, 'att.col.timeIn')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {records.map((r) => {
                        const dateObj = new Date(`${r.attendance_date}T00:00:00`);
                        const dayName = dateObj.toLocaleDateString(localeFor(lang), { weekday: 'short' });
                        const cfg = STATUS_CONFIG[r.status] ?? {
                          badgeClass: 'bg-muted text-muted-foreground',
                          dotClass: 'bg-muted',
                        };

                        return (
                          <tr key={r.id} className="hover:bg-muted/40 transition-colors" data-testid={`attendance-row-${r.attendance_date}`}>
                            <td className="py-2.5 font-medium">{r.attendance_date}</td>
                            <td className="py-2.5 text-muted-foreground">{dayName}</td>
                            <td className="py-2.5">
                              <span
                                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border ${cfg.badgeClass}`}
                                data-testid={`attendance-status-${r.attendance_date}`}
                              >
                                <span className={`h-1.5 w-1.5 rounded-full ${cfg.dotClass}`} />
                                {tCode(lang, 'att.status', r.status)}
                              </span>
                            </td>
                            <td className="py-2.5 text-end font-mono text-xs text-muted-foreground">
                              {r.arrival_time ?? '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
