'use client';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { runUnmarkedAttendanceCheck, type UnmarkedSection } from './actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DatePicker } from '@/components/ui/date-picker';
import { todayPk } from '@/lib/dates';

function todayIso() {
  return todayPk();
}

export function UnmarkedView({ campusId }: { campusId: string }) {
  const [pending, startTransition] = useTransition();
  const [date, setDate] = useState(todayIso());
  const [ran, setRan] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const [holidayReason, setHolidayReason] = useState<string | null>(null);
  const [sections, setSections] = useState<UnmarkedSection[]>([]);

  const onRun = () => {
    startTransition(async () => {
      const result = await runUnmarkedAttendanceCheck(campusId, date);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      setRan(true);
      setSkipped(result.skipped);
      setHolidayReason(result.holidayReason);
      setSections(result.sections);
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2 rounded-lg border p-4">
        <div className="space-y-1">
          <Label htmlFor="unmarked-date">Date</Label>
          <DatePicker id="unmarked-date" className="w-40" value={date} onChange={setDate} data-testid="unmarked-date" />
        </div>
        <Button type="button" disabled={pending} onClick={onRun} data-testid="unmarked-run">
          {pending ? 'Checking…' : 'Run check'}
        </Button>
      </div>

      {ran && skipped && (
        <p className="rounded-lg border border-warning/30 bg-warning-muted p-3 text-sm text-foreground" data-testid="unmarked-holiday-banner">
          Skipped — {holidayReason} is a declared holiday.
        </p>
      )}

      {ran && !skipped && sections.length === 0 && (
        <p className="text-sm text-muted-foreground" data-testid="unmarked-none">
          Every active section has attendance marked for this date.
        </p>
      )}

      {ran && !skipped && sections.length > 0 && (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Section</TableHead>
                <TableHead>Class teacher</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sections.map((s) => (
                <TableRow key={s.sectionId} data-testid={`unmarked-row-${s.sectionId}`}>
                  <TableCell>{s.sectionLabel}</TableCell>
                  <TableCell>{s.classTeacherName}</TableCell>
                  <TableCell data-testid={`unmarked-status-${s.sectionId}`}>
                    {s.status}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
