'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { addSubjects, saveWeeklyPeriods } from './actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type { Stage } from './stages-panel';

type ClassLevel = { id: string; name_en: string; curriculum_stage_id: string | null };
type Subject = { id: string; name_en: string };
type Mapping = { id: string; class_level_id: string; subject_id: string; weekly_periods: number };

const key = (classLevelId: string, subjectId: string) => `${classLevelId}:${subjectId}`;

export function PeriodsTable({
  campusId,
  sessionId,
  classLevels,
  subjects,
  mappings,
  electivePeriods,
  weeklyPeriods,
  stages,
}: {
  campusId: string;
  sessionId: string;
  classLevels: ClassLevel[];
  subjects: Subject[];
  mappings: Mapping[];
  electivePeriods: Record<string, number>;
  weeklyPeriods: Record<string, number | null>;
  stages: Stage[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [newSubject, setNewSubject] = useState('');
  const saved = useMemo(() => new Map(mappings.map((m) => [key(m.class_level_id, m.subject_id), m])), [mappings]);
  const [draft, setDraft] = useState<Map<string, number>>(new Map());

  const valueOf = (c: string, s: string) => draft.get(key(c, s)) ?? saved.get(key(c, s))?.weekly_periods ?? 0;
  const setCell = (c: string, s: string, raw: string) => {
    const n = raw === '' ? 0 : Math.max(0, Math.min(12, Math.trunc(Number(raw)) || 0));
    setDraft((d) => new Map(d).set(key(c, s), n));
  };
  const changed = Array.from(draft.entries()).filter(([k, v]) => (saved.get(k)?.weekly_periods ?? 0) !== v);

  const totalOf = (c: string) => subjects.reduce((sum, s) => sum + valueOf(c, s.id), 0) + (electivePeriods[c] ?? 0);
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
          if (replace || !valueOf(c.id, item.subjectId)) next.set(key(c.id, item.subjectId), item.weeklyPeriods);
        }
      }
      return next;
    });

  const add = (names: string[]) =>
    startTransition(async () => {
      const r = await addSubjects(names);
      if (r.error) return void toast.error(r.error);
      setNewSubject('');
      toast.success(`${names[0]} added.`);
      router.refresh();
    });

  const save = () =>
    startTransition(async () => {
      const cells = changed.map(([k, v]) => {
        const [classLevelId, subjectId] = k.split(':') as [string, string];
        return { classLevelId, subjectId, weeklyPeriods: v, existingId: saved.get(k)?.id ?? null };
      });
      const r = await saveWeeklyPeriods({ campusId, sessionId, cells });
      if (r.error) return void toast.error(r.error);
      toast.success('Subjects and periods saved.');
      setDraft(new Map());
      router.refresh();
    });

  return (
    <div className="space-y-4 rounded-lg border bg-card p-4" data-testid="periods-table">
      <div className="flex flex-wrap items-end gap-2">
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
        {staged.length > 0 && (
          <div className="flex items-center gap-3">
            <Button type="button" variant="outline" disabled={pending} onClick={fillFromStages} data-testid="fill-from-stages">
              Fill from stages
            </Button>
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
              Replace numbers already there
            </label>
          </div>
        )}
      </div>

      {subjects.length === 0 ? (
        <p className="text-sm text-muted-foreground">No subjects yet. Start your stages from the national scheme above, or add your own subjects.</p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="sticky left-0 bg-muted/50 p-2 text-left font-medium">Class</th>
                {subjects.map((s) => (
                  <th key={s.id} className="min-w-20 p-2 text-center font-medium">
                    {s.name_en}
                  </th>
                ))}
                <th className="p-2 text-center font-medium">Total a week</th>
              </tr>
            </thead>
            <tbody>
              {classLevels.map((c) => {
                const total = totalOf(c.id);
                const week = weeklyPeriods[c.id];
                const electives = electivePeriods[c.id] ?? 0;
                return (
                  <tr key={c.id} className="border-b last:border-0">
                    <td className="sticky left-0 bg-card p-2 font-medium">{c.name_en}</td>
                    {subjects.map((s) => {
                      const k = key(c.id, s.id);
                      const dirty = draft.has(k) && (saved.get(k)?.weekly_periods ?? 0) !== draft.get(k);
                      return (
                        <td key={s.id} className="p-1 text-center">
                          <Input
                            type="number"
                            min={0}
                            max={12}
                            inputMode="numeric"
                            aria-label={`${c.name_en} ${s.name_en} periods a week`}
                            value={valueOf(c.id, s.id) || ''}
                            placeholder="–"
                            onChange={(e) => setCell(c.id, s.id, e.target.value)}
                            className={cn('mx-auto h-8 w-14 text-center tabular-nums', dirty && 'border-primary bg-primary/5')}
                          />
                        </td>
                      );
                    })}
                    <td
                      data-testid="week-total"
                      className={cn('whitespace-nowrap p-2 text-center tabular-nums', week && total > week ? 'font-medium text-destructive' : 'text-muted-foreground')}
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

      <div className="flex items-center gap-3">
        <Button type="button" onClick={save} disabled={pending || changed.length === 0} data-testid="save-periods">
          {pending ? 'Saving…' : 'Save'}
        </Button>
        <p className="text-xs text-muted-foreground">
          {changed.length > 0 ? `${changed.length} unsaved ${changed.length === 1 ? 'change' : 'changes'}.` : 'Each box is how many periods a week that class has of that subject. Leave it empty if the class does not study it.'}
        </p>
      </div>
    </div>
  );
}
