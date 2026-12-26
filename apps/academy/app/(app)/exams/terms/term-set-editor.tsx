'use client';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useMemo, useState, useTransition } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { activateExamTerms, deleteExamTerm, lockExamTerm, upsertExamTerm } from './actions';
import { formatWeightPct, upsertExamTermSchema, type UpsertExamTermInput } from '@/lib/validation/exams';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ConfirmDialog } from '@/components/ui/modal';

export type ExamTermRow = {
  id: string;
  code: string;
  name: string;
  name_ur: string | null;
  sequence: number;
  weight_pct: number | null;
  counts_toward_annual: boolean;
  status: string;
};

type Props = {
  campusId: string;
  sessionId: string;
  canWrite: boolean;
  terms: ExamTermRow[];
};

const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft',
  active: 'Active — teachers can enter marks',
  locked: 'Locked — marks approved',
};

export function TermSetEditor({ campusId, sessionId, canWrite, terms }: Props) {
  const [pending, startTransition] = useTransition();

  // AC4: only the counting terms are in the total. A non-counting term
  // (weekly test, mock) carries its own weight for the report card and must
  // never move this figure — the same rule fn_validate_term_weightage()
  // applies, mirrored here so the Controller sees where they stand before
  // pressing Activate rather than only after.
  const countingTotal = useMemo(
    () => terms.filter((t) => t.counts_toward_annual).reduce((sum, t) => sum + Number(t.weight_pct ?? 0), 0),
    [terms],
  );
  const totalIsValid = Math.round(countingTotal * 100) === 10000;
  const hasDraft = terms.some((t) => t.status === 'draft');

  const {
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors },
  } = useForm<z.input<typeof upsertExamTermSchema>, unknown, UpsertExamTermInput>({
    resolver: zodResolver(upsertExamTermSchema),
    defaultValues: {
      campusId,
      sessionId,
      code: '',
      name: '',
      nameUr: '',
      sequence: terms.length + 1,
      weightPct: 0,
      countsTowardAnnual: true,
    },
  });

  // Saving a code that already exists replaces that term (it is how a term is edited), which
  // looked like adding a new one and quietly lost the old name and weight.
  const typedCode = (watch('code') ?? '').trim().toUpperCase();
  const existingTerm = typedCode ? terms.find((t) => t.code.toUpperCase() === typedCode) : undefined;

  const onSubmit = handleSubmit((values) => {
    const fd = new FormData();
    fd.set('campusId', campusId);
    fd.set('sessionId', sessionId);
    fd.set('code', values.code);
    fd.set('name', values.name);
    if (values.nameUr) fd.set('nameUr', values.nameUr);
    fd.set('sequence', String(values.sequence));
    fd.set('weightPct', String(values.weightPct));
    if (values.countsTowardAnnual) fd.set('countsTowardAnnual', 'on');

    startTransition(async () => {
      const result = await upsertExamTerm({ error: null }, fd);
      if (result.error) toast.error(result.error);
      else {
        toast.success(`${values.name} saved.`);
        reset({
          campusId,
          sessionId,
          code: '',
          name: '',
          nameUr: '',
          sequence: values.sequence + 1,
          weightPct: 0,
          countsTowardAnnual: true,
        });
      }
    });
  });

  const onActivate = () => {
    const fd = new FormData();
    fd.set('campusId', campusId);
    fd.set('sessionId', sessionId);
    startTransition(async () => {
      const result = await activateExamTerms({ error: null }, fd);
      // AC2's sentence reaches the screen exactly as the database wrote it.
      if (result.error) toast.error(result.error);
      else toast.success(`${result.activated} term(s) activated.`);
    });
  };

  const [termToRemove, setTermToRemove] = useState<ExamTermRow | null>(null);

  const confirmDeleteTerm = () => {
    if (!termToRemove) return;
    const fd = new FormData();
    fd.set('examTermId', termToRemove.id);
    startTransition(async () => {
      const result = await deleteExamTerm(fd);
      if (result.error) toast.error(result.error);
      else {
        toast.success('Term removed.');
        setTermToRemove(null);
      }
    });
  };

  const onLock = (id: string) => {
    const fd = new FormData();
    fd.set('examTermId', id);
    startTransition(async () => {
      const result = await lockExamTerm(fd);
      if (result.error) toast.error(result.error);
      else toast.success('Term locked.');
    });
  };

  return (
    <div className="space-y-6">
      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>#</TableHead>
              <TableHead>Code</TableHead>
              <TableHead>Term</TableHead>
              <TableHead>Weight</TableHead>
              <TableHead>Counts in final result</TableHead>
              <TableHead>Status</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {terms.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="text-muted-foreground" data-testid="exam-term-empty">
                  No exam terms yet. Add one with the form below.
                </TableCell>
              </TableRow>
            )}
            {terms.map((t) => (
              <TableRow key={t.id} className="last:border-0" data-testid={`exam-term-row-${t.code}`}>
                <TableCell className="tabular-nums">{t.sequence}</TableCell>
                <TableCell className="font-mono text-xs">{t.code}</TableCell>
                <TableCell>
                  {t.name}
                  {t.name_ur && <span className="ms-2 text-muted-foreground">{t.name_ur}</span>}
                </TableCell>
                <TableCell className="tabular-nums" data-testid={`exam-term-weight-${t.code}`}>
                  {formatWeightPct(Number(t.weight_pct ?? 0))}%
                </TableCell>
                <TableCell>{t.counts_toward_annual ? 'Yes' : 'No — not in the 100% total'}</TableCell>
                <TableCell data-testid={`exam-term-status-${t.code}`}>
                  {STATUS_LABEL[t.status] ?? t.status}
                </TableCell>
                <TableCell className="text-end">
                  {canWrite && t.status === 'draft' && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={pending}
                      onClick={() => setTermToRemove(t)}
                      className="text-destructive hover:text-destructive hover:bg-destructive/10"
                    >
                      Remove
                    </Button>
                  )}
                  {canWrite && t.status === 'active' && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={pending}
                      data-testid={`exam-term-lock-${t.code}`}
                      onClick={() => onLock(t.id)}
                    >
                      Lock (marks approved)
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <div className="flex flex-wrap items-center gap-4 rounded-lg border p-4">
        <div>
          <p className="text-sm text-muted-foreground">Total of counted terms</p>
          <p
            className={`text-2xl font-semibold tabular-nums ${totalIsValid ? '' : 'text-destructive'}`}
            data-testid="exam-term-counting-total"
          >
            {formatWeightPct(countingTotal)}%
          </p>
        </div>
        <p className="max-w-md text-xs text-muted-foreground">
          Counted terms must add up to exactly 100% before you can activate. Other terms still show on the report card.
        </p>
        {canWrite && (
          <Button className="ms-auto" disabled={pending || !hasDraft} data-testid="activate-terms" onClick={onActivate}>
            {pending ? 'Working…' : 'Activate exam terms'}
          </Button>
        )}
      </div>

      {canWrite && (
        <form onSubmit={onSubmit} className="grid grid-cols-2 gap-3 rounded-lg border p-4 md:grid-cols-6" noValidate>
          <div className="space-y-1">
            <Label htmlFor="code">Code</Label>
            <Input id="code" placeholder="T1" {...register('code')} />
            {errors.code && <p className="text-xs text-destructive">{errors.code.message}</p>}
          </div>
          <div className="space-y-1">
            <Label htmlFor="name">Term name</Label>
            <Input id="name" placeholder="First Term" {...register('name')} />
            {errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}
          </div>
          <div className="space-y-1">
            <Label htmlFor="nameUr">Name (Urdu)</Label>
            <Input id="nameUr" placeholder="پہلی سہ ماہی" {...register('nameUr')} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="sequence">Order</Label>
            <Input id="sequence" type="number" min={1} max={40} {...register('sequence')} />
            {errors.sequence && <p className="text-xs text-destructive">{errors.sequence.message}</p>}
          </div>
          <div className="space-y-1">
            <Label htmlFor="weightPct">Weight %</Label>
            <Input id="weightPct" type="number" step="0.01" min={0} max={100} {...register('weightPct')} />
            {errors.weightPct && <p className="text-xs text-destructive">{errors.weightPct.message}</p>}
          </div>
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <input type="checkbox" {...register('countsTowardAnnual')} />
            Counts in final result
          </label>
          {existingTerm && (
            <p className="col-span-full text-sm text-warning" data-testid="exam-term-will-update">
              {existingTerm.code} already exists ({existingTerm.name}). Saving replaces it.
            </p>
          )}
          <Button type="submit" disabled={pending} className="col-span-full w-fit" data-testid="save-exam-term">
            {pending ? 'Saving…' : existingTerm ? 'Update term' : 'Save term'}
          </Button>
        </form>
      )}

      <ConfirmDialog
        open={Boolean(termToRemove)}
        onClose={() => setTermToRemove(null)}
        onConfirm={confirmDeleteTerm}
        title="Remove exam term"
        description={
          termToRemove
            ? `Remove the draft exam term "${termToRemove.name}" (${termToRemove.code})? You cannot undo this.`
            : undefined
        }
        confirmLabel={pending ? 'Removing…' : 'Remove term'}
        destructive
        pending={pending}
      />
    </div>
  );
}
