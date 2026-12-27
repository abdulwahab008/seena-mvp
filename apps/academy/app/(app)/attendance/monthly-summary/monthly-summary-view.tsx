'use client';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { loadMonthlySummary, recomputeMonthlyAttendance, type SummaryRow } from './actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

export function MonthlySummaryView({
  campusId,
  sections,
  isAdmin,
}: {
  campusId: string;
  sections: { id: string; label: string }[];
  isAdmin: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [sectionId, setSectionId] = useState(sections[0]?.id ?? '');
  const [year, setYear] = useState(new Date().getFullYear());
  const [month, setMonth] = useState(new Date().getMonth() + 1);
  const [rows, setRows] = useState<SummaryRow[]>([]);
  const [loaded, setLoaded] = useState(false);

  const onLoad = () => {
    if (!sectionId) return;
    startTransition(async () => {
      const result = await loadMonthlySummary(sectionId, year, month);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      setRows(result.rows);
      setLoaded(true);
    });
  };

  const onRecompute = () => {
    const fd = new FormData();
    fd.set('campusId', campusId);
    fd.set('year', String(year));
    fd.set('month', String(month));
    startTransition(async () => {
      const result = await recomputeMonthlyAttendance({ error: null, count: null }, fd);
      if (result.error) toast.error(result.error);
      else {
        toast.success(`Recomputed ${result.count} enrolment(s).`);
        onLoad();
      }
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2 rounded-lg border p-4">
        <div className="space-y-1">
          <Label htmlFor="section">Section</Label>
          <Select value={sectionId} onValueChange={setSectionId}>
            <SelectTrigger id="section" className="w-48" data-testid="summary-section-trigger">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {sections.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="year">Year</Label>
          <Input
            id="year"
            type="number"
            className="w-24"
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            data-testid="summary-year"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="month">Month</Label>
          <Input
            id="month"
            type="number"
            min={1}
            max={12}
            className="w-20"
            value={month}
            onChange={(e) => setMonth(Number(e.target.value))}
            data-testid="summary-month"
          />
        </div>
        <Button type="button" disabled={pending} onClick={onLoad} data-testid="summary-load">
          Load
        </Button>
        {isAdmin && (
          <Button type="button" variant="outline" disabled={pending} onClick={onRecompute} data-testid="summary-recompute">
            Recompute
          </Button>
        )}
      </div>

      {loaded &&
        (rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No summary computed yet for this section/month.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <p className="border-b p-2 text-xs text-muted-foreground" data-testid="summary-formula">
              Attendance % is the days attended out of the days the register was taken, up to today. A day with no register does not count against a student; fill it in from
              the Attendance Register.
            </p>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Student</TableHead>
                  <TableHead>School days so far</TableHead>
                  <TableHead>Register taken</TableHead>
                  <TableHead>Present</TableHead>
                  <TableHead>Absent</TableHead>
                  <TableHead>Late</TableHead>
                  <TableHead>Half day</TableHead>
                  <TableHead>Leave</TableHead>
                  <TableHead>Attendance %</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.enrolmentId} data-testid={`summary-row-${r.enrolmentId}`}>
                    <TableCell>
                      {r.name} <span className="text-muted-foreground">({r.grNumber})</span>
                    </TableCell>
                    <TableCell>{r.workingDays}</TableCell>
                    <TableCell data-testid={`summary-marked-${r.enrolmentId}`}>
                      {r.markedDays}
                      {r.markedDays < r.workingDays && (
                        <span className="ms-1 text-xs text-warning" title="The register was not taken on every school day">
                          ({r.workingDays - r.markedDays} missing)
                        </span>
                      )}
                    </TableCell>
                    <TableCell>{r.presentDays}</TableCell>
                    <TableCell>{r.absentDays}</TableCell>
                    <TableCell>{r.lateCount}</TableCell>
                    <TableCell>{r.halfDayCount}</TableCell>
                    <TableCell>{r.leaveDays}</TableCell>
                    <TableCell data-testid={`summary-pct-${r.enrolmentId}`}>
                      {r.attendancePct === null ? '—' : `${r.attendancePct}%`}
                    </TableCell>
                    <TableCell>{r.stale ? <span className="text-warning">Stale</span> : 'Current'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ))}
    </div>
  );
}
