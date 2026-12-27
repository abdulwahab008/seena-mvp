'use client';

import { useMemo, useState, useTransition } from 'react';
import { toast } from 'sonner';
import Link from '@/components/app-link';
import { addSubjects, saveWeeklyPeriods } from './actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { fitToWeek, weekPeriods } from '@/lib/weekly-periods';
import { Modal } from '@/components/ui/modal';
import { StagesPanel, type Stage } from './stages-panel';
import { CurriculumMapper } from './curriculum-mapper';

type ClassLevel = { id: string; code: string; name_en: string; ordinal: number; curriculum_stage_id: string | null };
type Subject = { id: string; code: string; name_en: string };
type Mapping = {
  id: string;
  class_level_id: string;
  subject_id: string;
  weekly_periods: number;
  is_compulsory: boolean;
  elective_bucket: number | null;
};
// A class's periods a week of a subject, and the elective group it belongs to (null: everyone takes it).
type Cell = { n: number; bucket: number | null };

const key = (classLevelId: string, subjectId: string) => `${classLevelId}:${subjectId}`;

export function PeriodsTable({
  campusId,
  sessionId,
  streamId,
  classLevels,
  subjects,
  mappings,
  weeklyPeriods,
  commonTotals,
  stages,
  stageClasses,
  weeklyLoad,
}: {
  campusId: string;
  sessionId: string;
  streamId: string | null;
  commonTotals?: Record<string, number>;
  classLevels: ClassLevel[];
  subjects: Subject[];
  mappings: Mapping[];
  weeklyPeriods: Record<string, number | null>;
  stages: Stage[];
  stageClasses: { id: string; name_en: string; stageId: string | null }[];
  weeklyLoad: { class_level_id: string | null; total_weekly_periods: number | null }[];
}) {
  const [pending, startTransition] = useTransition();
  const [newSubject, setNewSubject] = useState('');
  const [openClass, setOpenClass] = useState<ClassLevel | null>(null);
  const saved = useMemo(() => new Map(mappings.map((m) => [key(m.class_level_id, m.subject_id), m])), [mappings]);
  const [draft, setDraft] = useState<Map<string, Cell>>(new Map());

  const savedCell = (k: string): Cell => ({ n: saved.get(k)?.weekly_periods ?? 0, bucket: saved.get(k)?.elective_bucket ?? null });
  const cellOf = (c: string, s: string) => draft.get(key(c, s)) ?? savedCell(key(c, s));
  const valueOf = (c: string, s: string) => cellOf(c, s).n;
  // Changing the number keeps the subject in its elective group.
  const setCell = (c: string, s: string, raw: string) => {
    const n = raw === '' ? 0 : Math.max(0, Math.min(12, Math.trunc(Number(raw)) || 0));
    setDraft((d) => new Map(d).set(key(c, s), { n, bucket: cellOf(c, s).bucket }));
  };
  const differs = (k: string, v: Cell) => savedCell(k).n !== v.n || (v.n > 0 && savedCell(k).bucket !== v.bucket);
  const changed = Array.from(draft.entries()).filter(([k, v]) => differs(k, v));

  const cellsOf = (c: string) => subjects.map((s) => ({ weeklyPeriods: valueOf(c, s.id), electiveBucket: cellOf(c, s.id).bucket }));
  const totalOf = (c: string) => weekPeriods(cellsOf(c)) + (commonTotals?.[c] ?? 0);
  const electivesOf = (c: string) => weekPeriods(cellsOf(c)) - weekPeriods(cellsOf(c).filter((x) => x.electiveBucket === null));
  const [replace, setReplace] = useState(false);
  const staged = classLevels.filter((c) => stages.some((st) => st.id === c.curriculum_stage_id && st.subjects.length));

  // Copies each class's stage list into its boxes: only the empty ones, or all of them when replacing.
  const fillFromStages = () =>
    setDraft((d) => {
      const next = new Map(d);
      for (const c of staged) {
        const stage = stages.find((st) => st.id === c.curriculum_stage_id)!;
        for (const item of stage.subjects) {
          if (!subjects.some((s) => s.id === item.subjectId)) continue;
          if (replace || !valueOf(c.id, item.subjectId)) next.set(key(c.id, item.subjectId), { n: item.weeklyPeriods, bucket: item.electiveBucket });
        }
      }
      return next;
    });

  // Every class whose subjects don't add up to its school week is rescaled to fit, keeping each subject's share.
  const offWeek = classLevels.filter((c) => weeklyPeriods[c.id] && totalOf(c.id) > 0 && totalOf(c.id) !== weeklyPeriods[c.id]);
  const fitAll = () => {
    const next = new Map(draft);
    const fitted: string[] = [];
    const failed: string[] = [];
    for (const c of offWeek) {
      const out = fitToWeek(cellsOf(c.id), weeklyPeriods[c.id]! - (commonTotals?.[c.id] ?? 0));
      if (!out) {
        failed.push(c.name_en);
        continue;
      }
      subjects.forEach((s, i) => {
        if (valueOf(c.id, s.id)) next.set(key(c.id, s.id), { n: out[i]!, bucket: cellOf(c.id, s.id).bucket });
      });
      fitted.push(c.name_en);
    }
    setDraft(next);
    if (fitted.length) toast.success(`${fitted.join(', ')} now fit ${fitted.length === 1 ? 'its' : 'their'} school week. Check the numbers, then Save.`);
    if (failed.length) toast.error(`${failed.join(', ')} ${failed.length === 1 ? 'has' : 'have'} more subjects than periods, so ${failed.length === 1 ? 'it' : 'they'} can't fit. Remove a subject or add periods.`);
  };

  const add = (names: string[]) =>
    startTransition(async () => {
      const r = await addSubjects(names);
      if (r.error) return void toast.error(r.error);
      setNewSubject('');
      toast.success(`${names[0]} added.`);
    });

  const save = () =>
    startTransition(async () => {
      const cells = changed.map(([k, v]) => {
        const [classLevelId, subjectId] = k.split(':') as [string, string];
        return { classLevelId, subjectId, weeklyPeriods: v.n, electiveBucket: v.bucket, existingId: saved.get(k)?.id ?? null };
      });
      const r = await saveWeeklyPeriods({ campusId, sessionId, streamId, cells });
      if (r.error) return void toast.error(r.error);
      toast.success('Subjects and periods saved.');
      setDraft(new Map());
    });

  return (
    <div className="space-y-4 rounded-lg border bg-card p-4" data-testid="periods-table">
      {streamId === null && (
        <div className="print:hidden">
        <StagesPanel stages={stages} classes={stageClasses} subjects={subjects} startOpen={mappings.length === 0}>
          {staged.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 border-t pt-4">
              <Button type="button" disabled={pending} onClick={fillFromStages} data-testid="fill-from-stages">
                Fill from stages
              </Button>
              <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
                <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
                Replace numbers already in the table
              </label>
            </div>
          )}
        </StagesPanel>
        </div>
      )}
      <div className="flex flex-wrap items-end gap-2 print:hidden">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            add([newSubject]);
          }}
        >
          <Input
            aria-label="New subject name"
            placeholder="Add a subject, e.g. Arabic"
            value={newSubject}
            onChange={(e) => setNewSubject(e.target.value)}
            className="w-56"
          />
          <Button type="submit" variant="outline" disabled={pending || !newSubject.trim()}>
            Add subject
          </Button>
        </form>
        <Button asChild variant="ghost">
          <Link href="/academic-setup/subjects">Edit or remove subjects</Link>
        </Button>
      </div>

      {subjects.length === 0 ? (
        <p className="text-sm text-muted-foreground">No subjects yet. Open &ldquo;Quick fill&rdquo; above and start from the national scheme, or add a subject here.</p>
      ) : (
        <div className="overflow-x-auto rounded-md border print:overflow-visible">
          <table className="w-full border-separate border-spacing-0 text-sm">
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th scope="col" className="sticky start-0 z-10 border-b border-e bg-muted px-3 py-2 text-start font-medium">Class</th>
                {subjects.map((s) => (
                  <th scope="col" key={s.id} className="min-w-20 border-b bg-muted px-2 py-2 text-center font-medium leading-tight">
                    {s.name_en}
                  </th>
                ))}
                <th scope="col" className="whitespace-nowrap border-b border-s bg-muted px-3 py-2 text-center font-medium sm:sticky sm:end-0 sm:z-10">Total a week</th>
              </tr>
            </thead>
            <tbody>
              {classLevels.map((c) => {
                const total = totalOf(c.id);
                const week = weeklyPeriods[c.id];
                const electives = electivesOf(c.id);
                return (
                  <tr key={c.id} className="group [&>td]:border-b [&:last-child>td]:border-b-0">
                    <td className="sticky start-0 z-10 whitespace-nowrap border-e bg-card px-3 py-1.5 font-medium group-hover:bg-muted">
                      {streamId === null ? (
                        <button
                          type="button"
                          onClick={() => setOpenClass(c)}
                          className="underline decoration-dotted underline-offset-4 hover:text-primary"
                          title={`Electives and copying for ${c.name_en}`}
                        >
                          {c.name_en}
                        </button>
                      ) : (
                        c.name_en
                      )}
                    </td>
                    {subjects.map((s) => {
                      const k = key(c.id, s.id);
                      const dirty = draft.has(k) && differs(k, draft.get(k)!);
                      const group = valueOf(c.id, s.id) > 0 ? cellOf(c.id, s.id).bucket : null;
                      return (
                        <td key={s.id} className="px-1 py-1.5 text-center group-hover:bg-muted/40">
                          <Input
                            type="number"
                            min={0}
                            max={12}
                            inputMode="numeric"
                            aria-label={`${c.name_en} ${s.name_en} periods a week`}
                            value={valueOf(c.id, s.id) || ''}
                            placeholder="–"
                            onChange={(e) => setCell(c.id, s.id, e.target.value)}
                            className={cn(
                              'mx-auto h-8 w-12 px-1 text-center tabular-nums placeholder:text-muted-foreground/40',
                              valueOf(c.id, s.id) ? 'font-medium' : 'border-transparent bg-muted/50 shadow-none',
                              dirty && 'border-primary bg-primary/5',
                            )}
                          />
                          {group !== null && (
                            <span className="block text-[11px] text-info" data-testid="elective-group">
                              Elective {group}
                            </span>
                          )}
                        </td>
                      );
                    })}
                    <td
                      data-testid="week-total"
                      className={cn(
                        'whitespace-nowrap border-s bg-card px-3 py-1.5 text-center tabular-nums group-hover:bg-muted sm:sticky sm:end-0 sm:z-10',
                        week && total > week ? 'font-semibold text-destructive' : 'text-muted-foreground',
                      )}
                      title={week && total > week ? `More than the ${week} periods in this class's week` : undefined}
                    >
                      {week ? `${total} / ${week}` : total}
                      {electives > 0 && <span className="block text-xs text-muted-foreground">incl. {electives} elective</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <Button type="button" onClick={save} disabled={pending || changed.length === 0} data-testid="save-periods">
          {pending ? 'Saving…' : 'Save'}
        </Button>
        <p className="text-xs text-muted-foreground">
          {changed.length > 0
            ? `${changed.length} unsaved ${changed.length === 1 ? 'change' : 'changes'}.`
            : 'Each box is how many periods a week that class has of that subject. Leave it empty if the class does not study it.'}
          {streamId === null && ' Click a class name for electives and copying.'}
        </p>
        {offWeek.length > 0 && (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={fitAll}
            data-testid="fit-to-week"
            title="Change each class's numbers so they fit its school week"
            className="ms-auto"
          >
            Fit {offWeek.length === 1 ? '1 class' : `${offWeek.length} classes`} to the school week
          </Button>
        )}
      </div>
      {/* Every change in this panel is saved as it is made, so Escape closes it without asking. The
          copy dialog inside it still asks for itself. */}
      <Modal open={openClass !== null} onClose={() => setOpenClass(null)} title={`${openClass?.name_en ?? ''} subjects`} size="xl" guardUnsaved={false}>
        {openClass && (
          <CurriculumMapper
            classLevelId={openClass.id}
            campusId={campusId}
            sessionId={sessionId}
            classLevels={classLevels}
            subjects={subjects}
            mappings={mappings}
            weeklyLoad={weeklyLoad}
            weeklyPeriods={weeklyPeriods}
          />
        )}
      </Modal>
    </div>
  );
}
