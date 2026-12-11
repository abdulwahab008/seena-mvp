import Link from '@/components/app-link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { supabaseServer } from '@/lib/supabase/server';
import { todayPk } from '@/lib/dates';
import { PrintButton } from '@/components/print-button';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { allRows } from '@/lib/supabase/all-rows';

export const metadata = { title: 'Leave taken' };

export const dynamic = 'force-dynamic';

export default async function LeaveTakenReportPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const thisYear = Number(todayPk().slice(0, 4));
  const asked = Number((await searchParams).year);
  const year = asked >= 2000 && asked <= thisYear ? asked : thisYear;

  const supabase = await supabaseServer();
  const [{ data: staff }, { data: leave }, { data: types }] = await Promise.all([
    supabase.from('staff').select('id, full_name, employee_code').eq('employment_status', 'active').order('full_name'),
    // In full: the days per person are added up from these rows.
    allRows((from, to) =>
      supabase
        .from('leave_application')
        .select('staff_id, working_days, leave_type_id')
        .eq('status', 'approved')
        .gte('from_date', `${year}-01-01`)
        .lte('from_date', `${year}-12-31`)
        .order('id')
        .range(from, to),
    ),
    supabase.from('leave_type').select('id, name_en').order('name_en'),
  ]);

  // Only the leave types someone actually took get a column.
  const used = new Set((leave ?? []).map((l) => l.leave_type_id));
  const columns = (types ?? []).filter((t) => used.has(t.id));
  const days = new Map<string, number>();
  for (const l of leave ?? []) days.set(`${l.staff_id}|${l.leave_type_id}`, (days.get(`${l.staff_id}|${l.leave_type_id}`) ?? 0) + Number(l.working_days));
  const personTotal = (staffId: string) => columns.reduce((n, t) => n + (days.get(`${staffId}|${t.id}`) ?? 0), 0);
  const typeTotal = (typeId: string) => (leave ?? []).filter((l) => l.leave_type_id === typeId).reduce((n, l) => n + Number(l.working_days), 0);
  const fmt = (n: number) => (n === 0 ? '—' : Number.isInteger(n) ? String(n) : n.toFixed(1));

  return (
    <>
      <PageHeader title="Leave taken" description="Approved leave days per person this year, by type of leave." actions={<div className="print:hidden"><PrintButton /></div>} />
      <div className="mb-4 flex items-center gap-2 print:hidden">
        <Button asChild variant="outline" size="sm" aria-label="Previous year">
          <Link href={`/staff/reports/leave?year=${year - 1}`}>
            <ChevronLeft className="h-4 w-4" />
          </Link>
        </Button>
        <span className="min-w-16 text-center font-medium">{year}</span>
        {year < thisYear && (
          <Button asChild variant="outline" size="sm" aria-label="Next year">
            <Link href={`/staff/reports/leave?year=${year + 1}`}>
              <ChevronRight className="h-4 w-4" />
            </Link>
          </Button>
        )}
      </div>
      {(staff ?? []).length === 0 ? (
        <p className="text-sm text-muted-foreground">No active staff yet.</p>
      ) : columns.length === 0 ? (
        <p className="text-sm text-muted-foreground">No approved leave in {year}.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              {columns.map((t) => (
                <TableHead key={t.id} className="text-right">
                  {t.name_en}
                </TableHead>
              ))}
              <TableHead className="text-right">Total days</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(staff ?? []).map((s) => (
              <TableRow key={s.id} data-testid="leave-report-row">
                <TableCell>
                  <span className="font-medium">{s.full_name}</span> <span className="text-xs text-muted-foreground">{s.employee_code}</span>
                </TableCell>
                {columns.map((t) => (
                  <TableCell key={t.id} className="tabular text-right">
                    {fmt(days.get(`${s.id}|${t.id}`) ?? 0)}
                  </TableCell>
                ))}
                <TableCell className="tabular text-right font-medium">{fmt(personTotal(s.id))}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell>Total</TableCell>
              {columns.map((t) => (
                <TableCell key={t.id} className="tabular text-right">
                  {fmt(typeTotal(t.id))}
                </TableCell>
              ))}
              <TableCell className="tabular text-right">{fmt(columns.reduce((n, t) => n + typeTotal(t.id), 0))}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      )}
    </>
  );
}
