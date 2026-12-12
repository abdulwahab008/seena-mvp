'use client';

import { TableCell, TableRow } from '@/components/ui/table';
import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { saveCoverage } from './actions';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import { Field, FieldErrorsScope, useFieldErrors } from '@/components/ui/field-errors';

export type CoverageUnit = {
  unitId: string;
  sequence: number;
  title: string;
  plannedPeriods: number;
  status: 'not_started' | 'in_progress' | 'completed';
  startedOn: string | null;
  completedOn: string | null;
  periodsUsed: number;
  inferred: boolean;
};

export function CoverageRow({ sectionId, subjectId, unit }: { sectionId: string; subjectId: string; unit: CoverageUnit }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState(unit.status);
  const [startedOn, setStartedOn] = useState(unit.startedOn ?? '');
  const [completedOn, setCompletedOn] = useState(unit.completedOn ?? '');
  const [periods, setPeriods] = useState(String(unit.periodsUsed));
  // Each problem goes under its own field in the row (audit UX-08); the database's refusals stay under Save.
  const fields = useFieldErrors();

  const save = () =>
    startTransition(async () => {
      const r = await saveCoverage({
        sectionId,
        subjectId,
        unitId: unit.unitId,
        status,
        startedOn: status === 'not_started' ? '' : startedOn,
        completedOn: status === 'completed' ? completedOn : '',
        periodsUsed: periods === '' ? undefined : Number(periods),
      });
      setError(fields.take(r));
      if (!r.error) {
        toast.success('Coverage saved.');
      }
    });

  return (
    <FieldErrorsScope fields={fields}>
      <TableRow className="[&>td]:align-top" data-testid="coverage-row">
        <TableCell>
          {unit.sequence}. {unit.title}
          <span className="block text-xs text-muted-foreground">{unit.plannedPeriods} planned periods</span>
          {unit.inferred && <span className="block text-xs text-muted-foreground">start date inferred</span>}
        </TableCell>
        <TableCell>
          <Field>
            <select name="status" aria-label={`Status of ${unit.title}`} value={status} onChange={(e) => setStatus(e.target.value as CoverageUnit['status'])} className="h-9 rounded-md border bg-background px-2">
              <option value="not_started">Not started</option>
              <option value="in_progress">In progress</option>
              <option value="completed">Completed</option>
            </select>
          </Field>
        </TableCell>
        <TableCell>
          <DatePicker id={`coverage-started-${unit.unitId}`} name="startedOn" aria-label={`Started on for ${unit.title}`} value={startedOn} disabled={status === 'not_started'} onChange={setStartedOn} className="w-44" />
        </TableCell>
        <TableCell>
          <DatePicker id={`coverage-completed-${unit.unitId}`} name="completedOn" aria-label={`Completed on for ${unit.title}`} value={completedOn} disabled={status !== 'completed'} onChange={setCompletedOn} className="w-44" />
        </TableCell>
        <TableCell>
          <Field>
            <input type="number" name="periodsUsed" min={0} aria-label={`Periods used for ${unit.title}`} value={periods} onChange={(e) => setPeriods(e.target.value)} className="h-9 w-20 rounded-md border bg-background px-2" />
          </Field>
        </TableCell>
        <TableCell>
          <Button size="sm" disabled={pending} onClick={save} data-testid="save-coverage">
            Save
          </Button>
          {error && (
            <p role="alert" className="mt-1 max-w-[12rem] text-xs text-destructive" data-testid="coverage-error">
              {error}
            </p>
          )}
        </TableCell>
      </TableRow>
    </FieldErrorsScope>
  );
}
