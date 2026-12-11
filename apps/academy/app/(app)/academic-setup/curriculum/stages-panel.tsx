'use client';

import { useState, useTransition, type ReactNode } from 'react';
import Link from '@/components/app-link';
import { useRouter } from 'next/navigation';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { X } from 'lucide-react';
import {
  deleteStage,
  saveStage,
  setClassStage,
  setStageSubjects,
  startFromNationalScheme,
} from './actions';
import {
  stageNameSchema,
  stageSubjectsSchema,
  type StageNameInput,
  type StageSubjectsInput,
} from '@/lib/validation/academic-setup';
import { useConfirm } from '@/components/use-confirm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { weekPeriods } from '@/lib/weekly-periods';

export type Stage = {
  id: string;
  name: string;
  subjects: { subjectId: string; weeklyPeriods: number; electiveBucket: number | null }[];
};
type ClassLevel = { id: string; name_en: string; stageId: string | null };
type Subject = { id: string; name_en: string };

function useRun() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const run = (work: () => Promise<{ error: string | null }>, ok?: string, after?: () => void) =>
    startTransition(async () => {
      const r = await work();
      if (r.error) return void toast.error(r.error);
      if (ok) toast.success(ok);
      after?.();
      router.refresh();
    });
  return [pending, run] as const;
}

function StageNameForm({ stage, onSaved }: { stage?: Stage; onSaved?: () => void }) {
  const [pending, run] = useRun();
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = useForm<StageNameInput>({
    resolver: zodResolver(stageNameSchema),
    defaultValues: { name: stage?.name ?? '' },
  });
  const onSubmit = handleSubmit((v) =>
    run(
      () => saveStage(stage?.id ?? null, v.name),
      stage ? 'Stage renamed.' : `${v.name} added.`,
      () => {
        reset(stage ? v : { name: '' });
        onSaved?.();
      },
    ),
  );
  return (
    <form onSubmit={onSubmit} className="flex flex-wrap items-start gap-2" noValidate>
      <div className="space-y-1">
        <Input
          aria-label={stage ? `Name of ${stage.name}` : 'New stage name'}
          placeholder={stage ? undefined : 'e.g. Junior School, O-Level, Hifz'}
          className={cn('h-9 w-64', stage && 'font-semibold')}
          {...register('name')}
        />
        {errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}
      </div>
      {(!stage || isDirty) && (
        <Button type="submit" size="sm" variant="outline" disabled={pending} className="h-9">
          {stage ? 'Rename' : 'Add stage'}
        </Button>
      )}
    </form>
  );
}

function StageSubjectsForm({ stage, subjects }: { stage: Stage; subjects: Subject[] }) {
  const [pending, run] = useRun();
  const [adding, setAdding] = useState('');
  const {
    register,
    control,
    handleSubmit,
    watch,
    reset,
    formState: { errors, isDirty },
  } = useForm<StageSubjectsInput>({
    resolver: zodResolver(stageSubjectsSchema),
    defaultValues: { items: stage.subjects },
  });
  const { fields, append, remove } = useFieldArray({ control, name: 'items' });
  const items = watch('items');
  const nameOf = (id: string) => subjects.find((s) => s.id === id)?.name_en ?? 'Subject';
  const unused = subjects.filter((s) => !items.some((i) => i.subjectId === s.id));
  const total = weekPeriods(items.map((i) => ({ weeklyPeriods: Number(i.weeklyPeriods) || 0, electiveBucket: i.electiveBucket })));

  const onSubmit = handleSubmit((v) =>
    run(
      () => setStageSubjects(stage.id, v),
      `${stage.name} subjects saved.`,
      () => reset(v),
    ),
  );

  return (
    <form onSubmit={onSubmit} className="space-y-2" noValidate>
      {fields.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No subjects yet. Choose them from &ldquo;Add a subject&rdquo; below.
        </p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {fields.map((f, i) => (
            <li
              key={f.id}
              className="flex items-center gap-1 rounded-md border bg-background py-1 pl-2 pr-1 text-sm"
            >
              <span>{nameOf(f.subjectId)}</span>
              <Input
                type="number"
                min={1}
                max={12}
                aria-label={`${stage.name} ${nameOf(f.subjectId)} periods a week`}
                className={cn(
                  'h-7 w-14 text-center tabular-nums',
                  errors.items?.[i] && 'border-destructive',
                )}
                {...register(`items.${i}.weeklyPeriods`, { valueAsNumber: true })}
              />
              <select
                aria-label={`Who takes ${nameOf(f.subjectId)} in ${stage.name}`}
                title="Everyone, or one elective group. Subjects in a group are taught at the same time."
                className="h-7 rounded border bg-background px-1 text-xs"
                {...register(`items.${i}.electiveBucket`, { setValueAs: (v) => (v === '' || v === null ? null : Number(v)) })}
              >
                <option value="">Everyone</option>
                {[1, 2, 3, 4].map((g) => (
                  <option key={g} value={g}>
                    Elective group {g}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => remove(i)}
                aria-label={`Remove ${nameOf(f.subjectId)} from ${stage.name}`}
                className="rounded p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {fields.length > 0 && (
        <p className="text-xs text-muted-foreground">
          &ldquo;Everyone&rdquo; means the whole class takes the subject. Put subjects where each student takes only one (like
          Biology or Computer Science) in the same elective group: they are taught in the same periods, so the class splits up.
          Whole groups such as Computer, Biology or Arts, each with their own sections, are made in{' '}
          <Link href="/academic-setup/streams" className="underline">
            Board, Groups &amp; Rules
          </Link>
          .
        </p>
      )}
      {errors.items && (
        <p className="text-xs text-destructive">
          {errors.items.message ??
            errors.items.root?.message ??
            'Periods a week must be between 1 and 12.'}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label={`Add a subject to ${stage.name}`}
          className="h-9 rounded-md border bg-background px-2 text-sm"
          value={adding}
          onChange={(e) => {
            if (!e.target.value) return;
            append({ subjectId: e.target.value, weeklyPeriods: 4, electiveBucket: null });
            setAdding('');
          }}
        >
          <option value="">Add a subject…</option>
          {unused.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name_en}
            </option>
          ))}
        </select>
        <span className="text-xs text-muted-foreground">{total} periods a week</span>
        {isDirty && (
          <Button type="submit" size="sm" disabled={pending}>
            {pending ? 'Saving…' : 'Save subjects'}
          </Button>
        )}
      </div>
    </form>
  );
}

function StageCard({
  stage,
  classes,
  stages,
  subjects,
}: {
  stage: Stage;
  classes: ClassLevel[];
  stages: Stage[];
  subjects: Subject[];
}) {
  const [pending, run] = useRun();
  const [ask, confirmDialog] = useConfirm();
  const stageName = (id: string | null) => stages.find((s) => s.id === id)?.name;
  const mine = classes.filter((c) => c.stageId === stage.id);
  const periods = weekPeriods(stage.subjects);

  return (
    <li
      className="rounded-lg border bg-background"
      data-testid="stage-card"
      data-stage={stage.name}
    >
      {confirmDialog}
      <details className="group">
        <summary className="flex cursor-pointer select-none flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3">
          <span className="font-semibold">{stage.name}</span>
          <span className="text-sm text-muted-foreground">
            {mine.length ? mine.map((c) => c.name_en).join(', ') : 'No classes yet'} ·{' '}
            {stage.subjects.length} subjects, {periods} periods a week
          </span>
        </summary>
        <div className="space-y-4 border-t p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <StageNameForm stage={stage} />
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="text-destructive"
              disabled={pending}
              onClick={async () => {
                if (
                  !(await ask({
                    title: `Delete ${stage.name}?`,
                    description:
                      'Its classes keep their subjects and periods. They just leave this stage.',
                    confirmLabel: 'Delete stage',
                    destructive: true,
                  }))
                )
                  return;
                run(() => deleteStage(stage.id), `${stage.name} deleted.`);
              }}
            >
              Delete stage
            </Button>
          </div>
          <div className="space-y-1.5">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Classes
            </p>
            <div
              className="flex flex-wrap gap-1.5"
              role="group"
              aria-label={`Classes in ${stage.name}`}
            >
              {classes.map((c) => {
                const here = c.stageId === stage.id;
                const elsewhere = !here && stageName(c.stageId);
                return (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={here}
                    disabled={pending}
                    title={elsewhere ? `In ${elsewhere}. Click to move it here.` : undefined}
                    onClick={() => run(() => setClassStage(c.id, here ? null : stage.id))}
                    className={cn(
                      'rounded-full border px-2.5 py-1 text-xs',
                      here
                        ? 'border-primary bg-primary text-primary-foreground'
                        : elsewhere
                          ? 'text-muted-foreground/60'
                          : 'text-muted-foreground hover:bg-muted',
                    )}
                  >
                    {c.name_en}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="space-y-1.5">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Subjects and periods a week
            </p>
            <StageSubjectsForm
              key={JSON.stringify(stage.subjects)}
              stage={stage}
              subjects={subjects}
            />
          </div>
        </div>
      </details>
    </li>
  );
}

export function StagesPanel({
  stages,
  classes,
  subjects,
  startOpen,
  children,
}: {
  stages: Stage[];
  classes: ClassLevel[];
  subjects: Subject[];
  startOpen: boolean;
  children?: ReactNode;
}) {
  const [pending, run] = useRun();
  const [open, setOpen] = useState(startOpen);
  return (
    <details
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      className="rounded-md border bg-muted/30"
      data-testid="stages-panel"
    >
      <summary className="cursor-pointer select-none px-4 py-3">
        <span className="font-medium">Quick fill: same subjects for several classes</span>
        <span className="ml-2 text-sm text-muted-foreground">
          {stages.length ? `${stages.length} ${stages.length === 1 ? 'stage' : 'stages'}` : 'Optional'}
        </span>
      </summary>
      <div className="space-y-4 border-t px-4 py-4">
        <p className="text-sm text-muted-foreground">
          A stage is a group of classes that study the same subjects, like Classes 1–3. Give each stage its subjects, then
          click &ldquo;Fill from stages&rdquo; to put them in the table. You can still change any box afterwards.
        </p>
        {stages.length === 0 && (
          <div className="flex flex-wrap items-center gap-3 rounded-md border border-dashed bg-background p-3 text-sm">
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => run(startFromNationalScheme, 'Stages made from the national scheme. Change anything you like.')}
              data-testid="start-national-scheme"
            >
              Start from the national scheme
            </Button>
            <span className="text-muted-foreground">
              Pre-primary, Classes 1–3, 4–5, 6–8, 9 and 10, with the subjects in the 2024 Scheme of Studies. Or add your own
              below.
            </span>
          </div>
        )}
        {stages.length > 0 && (
          <ul className="space-y-3">
            {stages.map((s) => (
              <StageCard key={s.id} stage={s} classes={classes} stages={stages} subjects={subjects} />
            ))}
          </ul>
        )}
        <StageNameForm />
        {children}
      </div>
    </details>
  );
}
