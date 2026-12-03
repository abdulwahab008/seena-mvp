import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { supabaseServer } from '@/lib/supabase/server';
import { todayPk, toPkDate } from '@/lib/dates';
import { cn } from '@/lib/utils';
import { PageHeader } from '@/components/ui/page-header';

export const dynamic = 'force-dynamic';

type Report = { href: string; label: string; hint: string; excel?: boolean };

const GROUPS: { title: string; reports: Report[] }[] = [
  {
    title: 'People',
    reports: [
      { href: '/staff/reports/strength', label: 'Staff strength', hint: 'Headcount by department, designation and gender' },
      { href: '/staff/directory', label: 'Staff directory', hint: 'Names, designations and contact numbers' },
      { href: '/staff/org-chart', label: 'Org chart', hint: 'Who reports to whom' },
      { href: '/staff/qualifications', label: 'Qualifications', hint: 'Degrees on file and whether HR has checked them' },
      { href: '/staff/compliance', label: 'Documents and expiries', hint: 'Missing or expiring CNICs and documents' },
    ],
  },
  {
    title: 'Attendance, leave and workload',
    reports: [
      { href: '/attendance/staff', label: 'Staff attendance', hint: 'Who was present, late or absent on a day' },
      { href: '/leave', label: 'Leave register', hint: 'Leave applied, approved and balances' },
      { href: '/staff/workload', label: 'Teacher workload', hint: 'Periods taught against each contract', excel: true },
      { href: '/staff/biometric', label: 'Fingerprint problems', hint: 'Missing sign-outs and unknown machine numbers' },
    ],
  },
  {
    title: 'Pay',
    reports: [
      { href: '/payroll/runs', label: 'Salary sheets and payslips', hint: 'Each month’s salary run, with payslips to print' },
      { href: '/payroll/statutory', label: 'EOBI, provident fund and tax', hint: 'Statutory deductions for each run', excel: true },
      { href: '/payroll/loans', label: 'Loans and advances', hint: 'What each person still owes' },
      { href: '/payroll/gratuity', label: 'Gratuity and provident fund', hint: 'Amounts built up per person' },
    ],
  },
  {
    title: 'Development and conduct',
    reports: [
      { href: '/staff/appraisals', label: 'Appraisals', hint: 'Cycles, scores and who has responded' },
      { href: '/staff/training', label: 'Training hours', hint: 'Training hours per person this year' },
      { href: '/staff/grievances', label: 'Grievances', hint: 'Complaints raised by staff and their outcome' },
      { href: '/staff/discipline', label: 'Disciplinary', hint: 'Overdue replies and current suspensions' },
      { href: '/staff/exits', label: 'Exits', hint: 'People leaving and their clearance' },
    ],
  },
  {
    title: 'Letters and cards',
    reports: [
      { href: '/staff/certificates', label: 'Experience and service certificates', hint: 'Issue and reprint certificates' },
      { href: '/id-cards', label: 'Staff ID cards', hint: 'Print ID cards' },
    ],
  },
];

export default async function StaffReportsPage() {
  const supabase = await supabaseServer();
  const today = todayPk();
  const in30 = toPkDate(new Date(Date.now() + 30 * 86400000));

  const [staff, attendance, onLeave, expiring, grievances, exits] = await Promise.all([
    supabase.from('staff').select('id', { count: 'exact', head: true }).eq('employment_status', 'active'),
    supabase.from('staff_attendance').select('status').eq('att_date', today),
    supabase.from('leave_application').select('id', { count: 'exact', head: true }).eq('status', 'approved').lte('from_date', today).gte('to_date', today),
    supabase.from('staff_document').select('id', { count: 'exact', head: true }).gte('expires_on', today).lte('expires_on', in30),
    supabase.from('staff_grievance').select('id', { count: 'exact', head: true }).in('status', ['open', 'in_review']),
    supabase.from('staff_exit').select('id', { count: 'exact', head: true }).neq('status', 'completed'),
  ]);
  const marked = attendance.data ?? [];
  const present = marked.filter((a) => a.status === 'present' || a.status === 'half_day').length;
  const late = marked.filter((a) => a.status === 'late').length;

  const tiles: { label: string; value: string; hint: string; href: string; warn?: boolean }[] = [
    { label: 'Staff', value: String(staff.count ?? 0), hint: 'Currently working', href: '/staff' },
    { label: 'In today', value: marked.length ? `${present + late}` : '—', hint: marked.length ? `${late} late` : 'Not marked yet', href: '/attendance/staff', warn: late > 0 },
    { label: 'On leave today', value: String(onLeave.count ?? 0), hint: 'Approved leave', href: '/leave' },
    { label: 'Documents expiring', value: String(expiring.count ?? 0), hint: 'In the next 30 days', href: '/staff/compliance', warn: (expiring.count ?? 0) > 0 },
    { label: 'Open grievances', value: String(grievances.count ?? 0), hint: 'Waiting for HR', href: '/staff/grievances', warn: (grievances.count ?? 0) > 0 },
    { label: 'Exits in progress', value: String(exits.count ?? 0), hint: 'Clearance not finished', href: '/staff/exits' },
  ];

  return (
    <>
      <PageHeader title="Staff reports" description="Today at a glance, and every staff and pay report in one place." />

      <div className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" data-testid="staff-kpis">
        {tiles.map((t) => (
          <Link key={t.label} href={t.href} className="rounded-lg border bg-card p-4 transition-colors hover:border-primary/40">
            <p className="text-xs text-muted-foreground">{t.label}</p>
            <p className={cn('text-2xl font-semibold tabular-nums', t.warn && 'text-warning')}>{t.value}</p>
            <p className="text-xs text-muted-foreground">{t.hint}</p>
          </Link>
        ))}
      </div>

      <div className="space-y-8">
        {GROUPS.map((g) => (
          <section key={g.title}>
            <h2 className="mb-3 text-sm font-semibold text-muted-foreground">{g.title}</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {g.reports.map((r) => (
                <Link
                  key={r.href}
                  href={r.href}
                  className="group flex items-center justify-between gap-3 rounded-lg border bg-card p-4 transition-colors hover:border-primary/40"
                  data-testid="report-row"
                >
                  <span>
                    <span className="flex items-center gap-2 font-medium">
                      {r.label}
                      {r.excel && <span className="rounded bg-success-muted px-1.5 py-0.5 text-[10px] font-semibold text-success">Excel</span>}
                    </span>
                    <span className="block text-sm text-muted-foreground">{r.hint}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                </Link>
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
