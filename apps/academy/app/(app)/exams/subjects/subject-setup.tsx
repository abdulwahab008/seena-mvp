'use client';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import Link from '@/components/app-link';
import { useMemo, useState, useTransition } from 'react';
import { toast } from 'sonner';
import { deleteExamSubject, upsertExamSubject } from './actions';
import type { ClassSubjectOption, ExamSubjectRow } from '@/lib/exams/subject-query';
import {
  MARK_COMPONENT_CODES,
  PASS_EXCEEDS_MAX,
  examSubjectTotalMax,
  type MarkComponentCode,
} from '@/lib/validation/exams';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Field, FieldErrorsScope, useFieldErrors } from '@/components/ui/field-errors';
import { ConfirmDialog } from '@/components/ui/modal';

type ComponentDraft = { component: MarkComponentCode; maxMarks: string; passMarks: string };

type Props = {
  examTermId: string;
  examTermLabel: string;
  canWrite: boolean;
  isTeacher?: boolean;
  assignedSubjectIds?: string[];
  configured: ExamSubjectRow[];
  options: ClassSubjectOption[];
};

const PRESETS: { label: string; description: string; drafts: ComponentDraft[] }[] = [
  {
    label: 'Theory 100',
    description: 'Standard 100 Marks (Pass: 40)',
    drafts: [{ component: 'theory', maxMarks: '100', passMarks: '40' }],
  },
  {
    label: 'Theory 75 + Practical 25',
    description: 'Science: 75/30 + 25/10',
    drafts: [
      { component: 'theory', maxMarks: '75', passMarks: '30' },
      { component: 'practical', maxMarks: '25', passMarks: '10' },
    ],
  },
  {
    label: 'Theory 80 + Viva 20',
    description: 'Languages/Arts: 80/32 + 20/8',
    drafts: [
      { component: 'theory', maxMarks: '80', passMarks: '32' },
      { component: 'viva', maxMarks: '20', passMarks: '8' },
    ],
  },
  {
    label: 'Single Paper 50',
    description: 'Midterm/Quiz: 50/20',
    drafts: [{ component: 'theory', maxMarks: '50', passMarks: '20' }],
  },
];

const BLANK: ComponentDraft[] = [{ component: 'theory', maxMarks: '', passMarks: '' }];

const describe = (o: ClassSubjectOption) =>
  `${o.className}${o.streamName ? ` ${o.streamName}` : ''} — ${o.subjectName}`;

export function SubjectSetup({
  examTermId,
  examTermLabel,
  canWrite,
  isTeacher = false,
  assignedSubjectIds = [],
  configured,
  options,
}: Props) {
  const [pending, startTransition] = useTransition();
  const [classSubjectId, setClassSubjectId] = useState('');
  const [drafts, setDrafts] = useState<ComponentDraft[]>(BLANK);
  // Each problem goes under its own field (audit UX-08); the database's refusals stay in the toast.
  const fields = useFieldErrors();

  // AC1: the total the Controller sees before saving. examSubjectTotalMax is
  // the same sum fn_exam_subject_total_max() computes in SQL.
  const totalMax = useMemo(
    () => examSubjectTotalMax(drafts.map((d) => ({ maxMarks: Number(d.maxMarks) }))),
    [drafts],
  );
  // AC2's rule, shown before the round trip. The database raises the same
  // sentence, and it is the database that actually refuses the save.
  const passExceedsMax = drafts.some(
    (d) => d.maxMarks !== '' && d.passMarks !== '' && Number(d.passMarks) > Number(d.maxMarks),
  );

  const setDraft = (i: number, patch: Partial<ComponentDraft>) =>
    setDrafts((prev) => prev.map((d, n) => (n === i ? { ...d, ...patch } : d)));

  const onSave = () => {
    if (!classSubjectId) {
      const rest = fields.take({ error: 'Choose a class subject.', fieldErrors: { classSubjectId: 'Choose a class subject.' } });
      if (rest) toast.error(rest);
      return;
    }
    const fd = new FormData();
    fd.set('examTermId', examTermId);
    fd.set('classSubjectId', classSubjectId);
    fd.set(
      'components',
      JSON.stringify(
        drafts
          .filter((d) => d.maxMarks !== '')
          .map((d) => ({ component: d.component, maxMarks: Number(d.maxMarks), passMarks: Number(d.passMarks || 0) })),
      ),
    );

    startTransition(async () => {
      const result = await upsertExamSubject({ error: null }, fd);
      if (result.error) {
        const rest = fields.take(result);
        if (rest) toast.error(rest);
      } else {
        toast.success('Exam setup saved.');
        fields.reset();
        setDrafts(BLANK);
        setClassSubjectId('');
      }
    });
  };

  const [subjectToRemove, setSubjectToRemove] = useState<ExamSubjectRow | null>(null);

  const confirmRemoveSubject = () => {
    if (!subjectToRemove) return;
    const fd = new FormData();
    fd.set('examSubjectId', subjectToRemove.id);
    startTransition(async () => {
      const result = await deleteExamSubject(fd);
      if (result.error) toast.error(result.error);
      else {
        toast.success('Exam setup removed.');
        setSubjectToRemove(null);
      }
    });
  };

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <h2 className="text-lg font-medium">Configured for {examTermLabel}</h2>
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Class</TableHead>
                <TableHead>Stream</TableHead>
                <TableHead>Subject</TableHead>
                <TableHead>Components</TableHead>
                <TableHead>Total max</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {configured.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="text-muted-foreground" data-testid="exam-subject-empty">
                    Nothing configured for this term yet.
                  </TableCell>
                </TableRow>
              )}
              {configured.map((row) => (
                <TableRow key={row.id} className="last:border-0" data-testid={`exam-subject-row-${row.subjectName}`}>
                  <TableCell>{row.className}</TableCell>
                  <TableCell>{row.streamName ?? '—'}</TableCell>
                  <TableCell>{row.subjectName}</TableCell>
                  <TableCell>
                    {row.components.map((c) => `${c.component} ${c.maxMarks}/${c.passMarks}`).join(', ')}
                  </TableCell>
                  <TableCell
                    className="font-semibold tabular-nums"
                    data-testid={`exam-subject-total-${row.subjectName}`}>
                    {row.totalMaxMarks}
                  </TableCell>
                  <TableCell className="text-right">
                    {canWrite && (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={pending}
                        onClick={() => setSubjectToRemove(row)}
                        className="text-destructive hover:text-destructive hover:bg-destructive/10"
                      >
                        Remove
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>

      <ConfirmDialog
        open={Boolean(subjectToRemove)}
        onClose={() => setSubjectToRemove(null)}
        onConfirm={confirmRemoveSubject}
        title="Remove Exam Subject Setup"
        description={
          subjectToRemove
            ? `Are you sure you want to remove the exam setup for "${subjectToRemove.subjectName}" (${subjectToRemove.className})? This removes the paper's maximum and pass marks for this term. A paper that already has marks or absences recorded cannot be removed.`
            : undefined
        }
        confirmLabel={pending ? 'Removing…' : 'Remove Subject'}
        destructive
        pending={pending}
      />

      {canWrite && (
        <section className="space-y-4 rounded-lg border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-medium">Configure a class subject</h2>
              <p className="text-xs text-muted-foreground">
                Configuration is per class, not per section — every section of the class inherits it with no further setup.
              </p>
            </div>
            {isTeacher && (
              <span className="text-xs bg-primary-muted text-primary font-medium px-2 py-0.5 rounded border border-primary/30">
                Teacher Assessment Setup
              </span>
            )}
          </div>

          <FieldErrorsScope fields={fields}>
            <div className="space-y-1">
              <Label htmlFor="classSubjectId">Class subject</Label>
              <Field>
                <select
                  id="classSubjectId"
                  name="classSubjectId"
                  className="h-9 w-full rounded-md border bg-background px-3 text-sm md:w-96"
                  value={classSubjectId}
                  data-testid="class-subject-select"
                  onChange={(e) => setClassSubjectId(e.target.value)}
                >
                  <option value="">Choose a class subject…</option>
                  {options.map((o) => (
                    <option key={o.id} value={o.id}>
                      {describe(o)}
                      {o.isConfigured ? ' (configured)' : ''}
                    </option>
                  ))}
                </select>
              </Field>
              {options.length === 0 && (
                <p className="text-sm text-muted-foreground" data-testid="no-class-subjects">
                  No class offers a subject yet. Map subjects to classes in{' '}
                  <Link href="/academic-setup/curriculum" className="underline">
                    Curriculum mapping
                  </Link>{' '}
                  first, then come back to set their marks.
                </p>
              )}
            </div>
          </FieldErrorsScope>

          {/* Quick Assessment Presets */}
          <div className="space-y-1.5 pt-1">
            <Label className="text-xs text-muted-foreground">Assessment Presets (Quick Fill):</Label>
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setDrafts(preset.drafts)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border bg-muted/40 hover:bg-primary/10 hover:border-primary/40 hover:text-primary transition-colors cursor-pointer"
                  title={preset.description}
                  data-testid={`preset-${preset.label.toLowerCase().replace(/[^a-z0-9]/g, '-')}`}
                >
                  <span>⚡</span>
                  <span>{preset.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            {drafts.map((d, i) => (
              <div key={i} className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid={`component-row-${i}`}>
                <div className="space-y-1">
                  <Label htmlFor={`component-${i}`}>Component</Label>
                  <select
                    id={`component-${i}`}
                    className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                    value={d.component}
                    onChange={(e) => setDraft(i, { component: e.target.value as MarkComponentCode })}
                  >
                    {MARK_COMPONENT_CODES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`maxMarks-${i}`}>Max marks</Label>
                  <Input
                    id={`maxMarks-${i}`}
                    type="number"
                    min={1}
                    value={d.maxMarks}
                    onChange={(e) => setDraft(i, { maxMarks: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`passMarks-${i}`}>Pass marks</Label>
                  <Input
                    id={`passMarks-${i}`}
                    type="number"
                    min={0}
                    value={d.passMarks}
                    onChange={(e) => setDraft(i, { passMarks: e.target.value })}
                  />
                </div>
                {drafts.length > 1 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="self-end"
                    onClick={() => setDrafts((prev) => prev.filter((_, n) => n !== i))}
                  >
                    Remove component
                  </Button>
                )}
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <Button
              variant="outline"
              size="sm"
              disabled={drafts.length >= MARK_COMPONENT_CODES.length}
              data-testid="add-component"
              onClick={() => setDrafts((prev) => [...prev, { component: 'practical', maxMarks: '', passMarks: '' }])}
            >
              Add component
            </Button>
            <p className="text-sm">
              Total max{' '}
              <span className="text-lg font-semibold tabular-nums" data-testid="draft-total-max">
                {totalMax}
              </span>
            </p>
            {passExceedsMax && (
              <p className="text-sm text-destructive" data-testid="draft-pass-error">
                {PASS_EXCEEDS_MAX}
              </p>
            )}
            <Button className="ml-auto" disabled={pending} data-testid="save-exam-subject" onClick={onSave}>
              {pending ? 'Saving…' : 'Save exam setup'}
            </Button>
          </div>
        </section>
      )}

      <p className="text-sm text-muted-foreground" data-testid="mark-entry-link">
        Teachers enter marks against this setup in{' '}
        <Link href="/exams/marks" className="underline">
          Mark entry
        </Link>
        .
      </p>
    </div>
  );
}
