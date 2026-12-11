import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { todayKarachi } from '@/lib/hr/current-role';
import { formatVariance, isoWeekOf, mondayOfIsoWeek, shiftIsoWeek, workloadFlag, type WorkloadRow } from '@/lib/reports/teacher-workload';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { RefreshButton } from './refresh-button';
import { frameCampuses } from '@/lib/frame';

export const metadata = { title: 'Teacher workload' };

export const dynamic = 'force-dynamic';

export default async function TeacherWorkloadPage({ searchParams }: { searchParams: Promise<{ campus?: string; week?: string }> }) {
  const sp = await searchParams;
  const supabase = await supabaseServer();
  const { data: campuses } = await frameCampuses('name');
  const campus = (campuses ?? []).find((c) => c.id === sp.campus) ?? (campuses ?? [])[0];
  if (!campus) return <p className="text-sm text-muted-foreground">No campus is available to your account.</p>;

  const week = sp.week && mondayOfIsoWeek(sp.week) ? sp.week : isoWeekOf(todayKarachi());
  const { data, error } = await supabase.rpc('get_teacher_workload', { p_campus: campus.id, p_iso_week: week });
  const rows = (data ?? []) as WorkloadRow[];
  const prev = shiftIsoWeek(week, -1);
  const next = shiftIsoWeek(week, 1);
  const base = `/staff/workload?campus=${campus.id}`;

  const monday = mondayOfIsoWeek(week)!;
  const sunday = new Date(`${monday}T00:00:00Z`);
  sunday.setUTCDate(sunday.getUTCDate() + 6);
  const fmt = (d: Date, withYear: boolean) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' });
  const weekLabel = `${fmt(new Date(`${monday}T00:00:00Z`), false)} – ${fmt(sunday, true)}`;
  const total = (k: 'timetabled_periods' | 'delivered_periods' | 'not_delivered_periods' | 'substituted_periods') => rows.reduce((n, r) => n + Number(r[k] ?? 0), 0);
  const noContract = rows.filter((r) => r.contracted_periods == null).length;

  return (
    <>
      <PageHeader
        title="Teacher workload"
        description="Each teacher's periods for the week against the periods in their contract. Substitution cover is counted separately."
        actions={
          <div className="flex items-center gap-2">
            <RefreshButton campusId={campus.id} />
            <Button asChild variant="outline">
              <a href={`/api/reports/teacher-workload?campus=${campus.id}&week=${week}`} data-testid="export-workload">
                Download Excel
              </a>
            </Button>
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button asChild variant="outline" size="sm" aria-label="Previous week">
          <Link href={`${base}&week=${prev ?? week}`}>
            <ChevronLeft className="h-4 w-4" />
          </Link>
        </Button>
        <span className="min-w-48 text-center font-medium" data-testid="workload-week" data-week={week}>
          {weekLabel}
        </span>
        <Button asChild variant="outline" size="sm" aria-label="Next week">
          <Link href={`${base}&week=${next ?? week}`}>
            <ChevronRight className="h-4 w-4" />
          </Link>
        </Button>
        {week !== isoWeekOf(todayKarachi()) && (
          <Button asChild variant="ghost" size="sm">
            <Link href={base}>This week</Link>
          </Button>
        )}
      </div>

      {error ? (
        <p role="alert" className="text-sm text-destructive">You cannot view the workload report for this campus.</p>
      ) : rows.length === 0 ? (
        <EmptyState
          title="No teaching periods this week"
          description="Teachers appear here once a timetable is published for this week. If you just published one, press Refresh now."
          action={
            <Button asChild variant="outline">
              <Link href="/academic-setup/timetable">Go to the timetable</Link>
            </Button>
          }
        />
      ) : (
        <div className="space-y-2">
          <div className="overflow-x-auto rounded-lg border bg-card">
            <Table className="min-w-[760px]" data-testid="workload-table">
              <TableHeader>
                <TableRow>
                  <TableHead>Teacher</TableHead>
                  <TableHead className="text-right">In contract</TableHead>
                  <TableHead className="text-right">On timetable</TableHead>
                  <TableHead className="text-right">Difference</TableHead>
                  <TableHead className="text-right">Taught</TableHead>
                  <TableHead className="text-right">Missed</TableHead>
                  <TableHead className="text-right">Covered for others</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow
                    key={r.staff_id}
                    className={cn(r.all_not_delivered ? 'bg-destructive/5' : r.is_overloaded ? 'bg-warning-muted/60' : '')}
                    data-testid={`workload-row-${r.employee_code}`}>
                    <TableCell>
                      <span className="font-medium">{r.staff_name}</span> <span className="text-xs text-muted-foreground">{r.employee_code}</span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{r.contracted_periods ?? <span className="text-muted-foreground">Not set</span>}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.timetabled_periods}</TableCell>
                    <TableCell
                      className={cn('text-right font-medium tabular-nums', (r.variance ?? 0) > 0 ? 'text-warning' : (r.variance ?? 0) < 0 ? 'text-info' : '')}
                      data-testid="variance">
                      {formatVariance(r.variance)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{r.delivered_periods}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.not_delivered_periods}</TableCell>
                    <TableCell className="text-right tabular-nums" data-testid="substituted">
                      {r.substituted_periods}
                    </TableCell>
                    <TableCell>{workloadFlag(r) && <Badge variant={r.all_not_delivered ? 'destructive' : 'warning'}>{workloadFlag(r)}</Badge>}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter className="border-t-2 font-semibold">
                <TableRow>
                  <TableCell>Total ({rows.length} teachers)</TableCell>
                  <TableCell />
                  <TableCell className="text-right tabular-nums">{total('timetabled_periods')}</TableCell>
                  <TableCell />
                  <TableCell className="text-right tabular-nums">{total('delivered_periods')}</TableCell>
                  <TableCell className="text-right tabular-nums">{total('not_delivered_periods')}</TableCell>
                  <TableCell className="text-right tabular-nums">{total('substituted_periods')}</TableCell>
                  <TableCell />
                </TableRow>
              </TableFooter>
            </Table>
          </div>
          <p className="text-xs text-muted-foreground">
            {noContract > 0 && <>{noContract} {noContract === 1 ? 'teacher has' : 'teachers have'} no periods set in their contract; add them in the Contract section of the teacher&apos;s profile. </>}
            Figures update every night, or press Refresh now after publishing a timetable or approving leave.
          </p>
        </div>
      )}
    </>
  );
}
