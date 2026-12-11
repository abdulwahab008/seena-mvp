import Link from '@/components/app-link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { supabaseServer } from '@/lib/supabase/server';
import { todayPk } from '@/lib/dates';
import { PrintButton } from '@/components/print-button';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { allRows } from '@/lib/supabase/all-rows';

export const metadata = { title: 'Staff attendance by month' };

export const dynamic = 'force-dynamic';

const COLS = [
  ['present', 'Present'],
  ['late', 'Late'],
  ['half_day', 'Half day'],
  ['absent', 'Absent'],
  ['on_leave', 'On leave'],
] as const;
type Status = (typeof COLS)[number][0];

function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y!, m! - 1 + by, 1));
  return d.toISOString().slice(0, 7);
}

export default async function StaffAttendanceReportPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { month: asked } = await searchParams;
  const thisMonth = todayPk().slice(0, 7);
  const month = asked && /^\d{4}-\d{2}$/.test(asked) && asked <= thisMonth ? asked : thisMonth;
  const from = `${month}-01`;
  const to = `${shiftMonth(month, 1)}-01`;
  const label = new Date(`${from}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

  const supabase = await supabaseServer();
  const [{ data: staff }, { data: marks }] = await Promise.all([
    supabase.from('staff').select('id, full_name, employee_code').eq('employment_status', 'active').order('full_name'),
    // Read in full: 45 staff marked on 23 working days is already more than the 1,000 rows the API
    // hands back at a time, and the days past that were simply missing from the totals.
    allRows((first, last) => supabase.from('staff_attendance').select('staff_id, status').gte('att_date', from).lt('att_date', to).order('id').range(first, last)),
  ]);
  const counts = new Map<string, Record<Status, number>>();
  for (const m of marks ?? []) {
    const c = counts.get(m.staff_id) ?? { present: 0, late: 0, half_day: 0, absent: 0, on_leave: 0 };
    c[m.status as Status] = (c[m.status as Status] ?? 0) + 1;
    counts.set(m.staff_id, c);
  }
  const total = (k: Status) => [...counts.values()].reduce((n, c) => n + c[k], 0);

  return (
    <>
      <PageHeader
        title="Staff attendance by month"
        description="How many days each person was present, late, on half day, absent or on leave."
        actions={<div className="print:hidden"><PrintButton /></div>}
      />
      <div className="mb-4 flex items-center gap-2 print:hidden">
        <Button asChild variant="outline" size="sm" aria-label="Previous month">
          <Link href={`/staff/reports/attendance?month=${shiftMonth(month, -1)}`}>
            <ChevronLeft className="h-4 w-4" />
          </Link>
        </Button>
        <span className="min-w-36 text-center font-medium" data-testid="report-month">
          {label}
        </span>
        {month < thisMonth && (
          <Button asChild variant="outline" size="sm" aria-label="Next month">
            <Link href={`/staff/reports/attendance?month=${shiftMonth(month, 1)}`}>
              <ChevronRight className="h-4 w-4" />
            </Link>
          </Button>
        )}
      </div>
      <p className="mb-2 hidden font-medium print:block">{label}</p>
      {(staff ?? []).length === 0 ? (
        <p className="text-sm text-muted-foreground">No active staff yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              {COLS.map(([k, l]) => (
                <TableHead key={k} className="text-right">
                  {l}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {(staff ?? []).map((s) => {
              const c = counts.get(s.id);
              return (
                <TableRow key={s.id} data-testid="attendance-report-row">
                  <TableCell>
                    <span className="font-medium">{s.full_name}</span> <span className="text-xs text-muted-foreground">{s.employee_code}</span>
                  </TableCell>
                  {COLS.map(([k]) => (
                    <TableCell key={k} className={`tabular text-right ${k === 'late' && c?.late ? 'text-warning' : ''} ${k === 'absent' && c?.absent ? 'text-destructive' : ''}`}>
                      {c ? c[k] : '—'}
                    </TableCell>
                  ))}
                </TableRow>
              );
            })}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell>Total</TableCell>
              {COLS.map(([k]) => (
                <TableCell key={k} className="tabular text-right">
                  {total(k)}
                </TableCell>
              ))}
            </TableRow>
          </TableFooter>
        </Table>
      )}
    </>
  );
}
