import Link from '@/components/app-link';
import { ChevronRight } from 'lucide-react';
import { supabaseServer } from '@/lib/supabase/server';
import { todayPk, toPkDate } from '@/lib/dates';
import { cn } from '@/lib/utils';
import { PageHeader } from '@/components/ui/page-header';

export const metadata = { title: 'Staff reports' };

export const dynamic = 'force-dynamic';

type Report = { href: string; label: string; hint: string };

// Only reports live here; the pages they summarise (Leave, Exits, Appraisals…) stay in the menu.
const REPORTS: Report[] = [
  { href: '/staff/reports/strength', label: 'Staff strength', hint: 'Headcount by department and designation, men and women' },
  { href: '/staff/reports/staff-list', label: 'Staff list', hint: 'Everyone working now, with designation, joining date and contract' },
  { href: '/staff/reports/attendance', label: 'Staff attendance by month', hint: 'Days present, late, absent and on leave for each person' },
  { href: '/staff/reports/leave', label: 'Leave taken', hint: 'Approved leave days for each person this year, by type' },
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
      <PageHeader title="Staff reports" description="Today at a glance, and reports you can print." />

      <div className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" data-testid="staff-kpis">
        {tiles.map((t) => (
          <Link key={t.label} href={t.href} className="rounded-lg border bg-card p-4 transition-colors hover:border-primary/40">
            <p className="text-xs text-muted-foreground">{t.label}</p>
            <p className={cn('text-2xl font-semibold tabular-nums', t.warn && 'text-warning')}>{t.value}</p>
            <p className="text-xs text-muted-foreground">{t.hint}</p>
          </Link>
        ))}
      </div>

      <h2 className="mb-3 text-sm font-semibold text-muted-foreground">Reports</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {REPORTS.map((r) => (
          <Link
            key={r.href}
            href={r.href}
            className="group flex items-center justify-between gap-3 rounded-lg border bg-card p-4 transition-colors hover:border-primary/40"
            data-testid="report-row"
          >
            <span>
              <span className="block font-medium">{r.label}</span>
              <span className="block text-sm text-muted-foreground">{r.hint}</span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
          </Link>
        ))}
      </div>
      <p className="mt-6 text-sm text-muted-foreground">
        Pay reports (salary sheets, EOBI and tax) are under Payroll, and the teacher workload report under Staff → Teacher Workload.
      </p>
    </>
  );
}
