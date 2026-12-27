'use client';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useState, useTransition } from 'react';
import { useForm, Controller } from 'react-hook-form';
import type { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { declareCompetency, verifyCompetency, suggestSubstitutes, type SubstituteCandidate } from './actions';
import {
  declareCompetencySchema,
  suggestSubstitutesSchema,
  type DeclareCompetencyInput,
  type SuggestSubstitutesInput,
} from '@/lib/validation/academic-setup';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { PersonPicker } from '@/components/ui/person-picker';

type StaffOption = { id: string; full_name: string };
type SubjectOption = { id: string; name_en: string };
type ClassLevelOption = { id: string; name_en: string; ordinal: number };
type CompetencyRow = {
  id: string;
  staff_id: string;
  subject_id: string;
  min_class_ordinal: number;
  max_class_ordinal: number;
  source: 'DECLARED' | 'INFERRED' | 'VERIFIED';
};

export function CompetencyRegistry({
  staff,
  subjects,
  staffNames = staff,
  subjectNames = subjects,
  classLevels,
  competencies,
}: {
  staff: StaffOption[];
  subjects: SubjectOption[];
  /** Everyone and every subject, so a row for someone no longer offered (or a retired subject) still shows a name. */
  staffNames?: StaffOption[];
  subjectNames?: SubjectOption[];
  classLevels: ClassLevelOption[];
  competencies: CompetencyRow[];
}) {
  const [pending, startTransition] = useTransition();
  const staffName = (id: string) => staffNames.find((s) => s.id === id)?.full_name ?? 'Former staff member';
  const subjectName = (id: string) => subjectNames.find((s) => s.id === id)?.name_en ?? 'Removed subject';
  const classLabel = (ordinal: number) => classLevels.find((c) => c.ordinal === ordinal)?.name_en ?? `ordinal ${ordinal}`;

  const {
    handleSubmit,
    control,
    reset,
    formState: { errors },
  } = useForm<z.input<typeof declareCompetencySchema>, unknown, DeclareCompetencyInput>({ resolver: zodResolver(declareCompetencySchema) });

  const onDeclare = handleSubmit((values) => {
    const fd = new FormData();
    fd.set('staffId', values.staffId);
    fd.set('subjectId', values.subjectId);
    fd.set('minClassOrdinal', String(values.minClassOrdinal));
    fd.set('maxClassOrdinal', String(values.maxClassOrdinal));

    startTransition(async () => {
      const result = await declareCompetency({ error: null }, fd);
      if (result.error) toast.error(result.error);
      else {
        toast.success('Competency saved.');
        reset({ staffId: '', subjectId: '' });
      }
    });
  });

  const onVerify = (staffId: string, subjectId: string) => {
    const fd = new FormData();
    fd.set('staffId', staffId);
    fd.set('subjectId', subjectId);
    startTransition(async () => {
      const result = await verifyCompetency({ error: null }, fd);
      if (result.error) toast.error(result.error);
      else toast.success('Competency verified.');
    });
  };

  const [candidates, setCandidates] = useState<SubstituteCandidate[] | null>(null);
  const {
    handleSubmit: handleFindSubmit,
    control: findControl,
    formState: { errors: findErrors },
  } = useForm<SuggestSubstitutesInput>({ resolver: zodResolver(suggestSubstitutesSchema) });

  const onFindSubstitutes = handleFindSubmit((values) => {
    const fd = new FormData();
    fd.set('subjectId', values.subjectId);
    fd.set('classLevelId', values.classLevelId);
    startTransition(async () => {
      const result = await suggestSubstitutes({ error: null, candidates: null }, fd);
      if (result.error) toast.error(result.error);
      setCandidates(result.candidates);
    });
  });

  return (
    <div className="space-y-6">
      <form onSubmit={onDeclare} className="grid grid-cols-2 gap-3 rounded-lg border p-4 md:grid-cols-4" noValidate>
        <div className="space-y-1">
          <Label htmlFor="staffId">Teacher</Label>
          <Controller
            control={control}
            name="staffId"
            render={({ field }) => (
              <PersonPicker
                id="staffId"
                data-testid="competency-staff-trigger"
                value={field.value}
                onValueChange={field.onChange}
                placeholder="Select a teacher"
                options={staff.map((s) => ({ value: s.id, label: s.full_name }))}
              />
            )}
          />
          {errors.staffId && <p className="text-xs text-destructive">{errors.staffId.message}</p>}
        </div>
        <div className="space-y-1">
          <Label htmlFor="subjectId">Subject</Label>
          <Controller
            control={control}
            name="subjectId"
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id="subjectId" data-testid="competency-subject-trigger">
                  <SelectValue placeholder="Select a subject" />
                </SelectTrigger>
                <SelectContent>
                  {subjects.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name_en}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
          {errors.subjectId && <p className="text-xs text-destructive">{errors.subjectId.message}</p>}
        </div>
        <div className="space-y-1">
          <Label htmlFor="minClassOrdinal">From class</Label>
          <Controller
            control={control}
            name="minClassOrdinal"
            render={({ field }) => (
              <Select value={field.value === undefined ? '' : String(field.value)} onValueChange={(v) => field.onChange(Number(v))}>
                <SelectTrigger id="minClassOrdinal" data-testid="competency-min-class-trigger">
                  <SelectValue placeholder="From" />
                </SelectTrigger>
                <SelectContent>
                  {classLevels.map((c) => (
                    <SelectItem key={c.id} value={c.ordinal.toString()}>
                      {c.name_en}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
          {errors.minClassOrdinal && <p className="text-xs text-destructive">{errors.minClassOrdinal.message}</p>}
        </div>
        <div className="space-y-1">
          <Label htmlFor="maxClassOrdinal">To class</Label>
          <Controller
            control={control}
            name="maxClassOrdinal"
            render={({ field }) => (
              <Select value={field.value === undefined ? '' : String(field.value)} onValueChange={(v) => field.onChange(Number(v))}>
                <SelectTrigger id="maxClassOrdinal" data-testid="competency-max-class-trigger">
                  <SelectValue placeholder="To" />
                </SelectTrigger>
                <SelectContent>
                  {classLevels.map((c) => (
                    <SelectItem key={c.id} value={c.ordinal.toString()}>
                      {c.name_en}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
          {errors.maxClassOrdinal && <p className="text-xs text-destructive">{errors.maxClassOrdinal.message}</p>}
        </div>
        <Button type="submit" disabled={pending} className="col-span-full w-fit">
          {pending ? 'Saving…' : 'Declare competency'}
        </Button>
      </form>

      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Teacher</TableHead>
              <TableHead>Subject</TableHead>
              <TableHead>Range</TableHead>
              <TableHead>Source</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {competencies.map((c) => (
              <TableRow key={c.id} data-testid={`competency-row-${staffName(c.staff_id)}-${subjectName(c.subject_id)}`} className="last:border-0">
                <TableCell>{staffName(c.staff_id)}</TableCell>
                <TableCell>{subjectName(c.subject_id)}</TableCell>
                <TableCell>
                  {classLabel(c.min_class_ordinal)} – {classLabel(c.max_class_ordinal)}
                </TableCell>
                <TableCell className="text-muted-foreground">{c.source}</TableCell>
                <TableCell>
                  {c.source !== 'VERIFIED' && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={pending}
                      onClick={() => onVerify(c.staff_id, c.subject_id)}
                    >
                      Verify
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
            {competencies.length === 0 && (
              <TableRow>
                <TableCell className="text-muted-foreground" colSpan={5}>
                  No competencies declared yet.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      <div className="space-y-3 rounded-lg border p-4">
        <h2 className="text-sm font-medium">Find a substitute</h2>
        <form onSubmit={onFindSubstitutes} className="grid grid-cols-2 gap-3 md:grid-cols-4" noValidate>
          <div className="space-y-1">
            <Label htmlFor="findSubjectId">Subject</Label>
            <Controller
              control={findControl}
              name="subjectId"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="findSubjectId" data-testid="find-substitute-subject-trigger">
                    <SelectValue placeholder="Select a subject" />
                  </SelectTrigger>
                  <SelectContent>
                    {subjects.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name_en}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            {findErrors.subjectId && <p className="text-xs text-destructive">{findErrors.subjectId.message}</p>}
          </div>
          <div className="space-y-1">
            <Label htmlFor="findClassLevelId">Class</Label>
            <Controller
              control={findControl}
              name="classLevelId"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="findClassLevelId" data-testid="find-substitute-class-trigger">
                    <SelectValue placeholder="Select a class" />
                  </SelectTrigger>
                  <SelectContent>
                    {classLevels.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name_en}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            {findErrors.classLevelId && <p className="text-xs text-destructive">{findErrors.classLevelId.message}</p>}
          </div>
          <Button type="submit" disabled={pending} variant="outline" className="w-fit self-end">
            {pending ? 'Searching…' : 'Find substitutes'}
          </Button>
        </form>

        {candidates && (
          <ul className="space-y-1 text-sm" data-testid="substitute-results">
            {candidates.length === 0 && <li className="text-muted-foreground">No candidates found.</li>}
            {candidates.map((cand) => (
              <li key={cand.staff_id} data-testid={`substitute-candidate-${cand.full_name}`}>
                {cand.full_name} — {cand.source}
                {cand.out_of_range && <span className="ms-2 rounded-full border px-2 py-0.5 text-xs text-muted-foreground">out of class range</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
