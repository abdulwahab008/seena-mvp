'use client';

import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { addSubjects, saveWeeklyPeriods } from './actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { spreadPeriods } from '@/lib/weekly-periods';
import { missingSubjects, subjectTemplate, templateName } from '@/lib/subject-templates';

type ClassLevel = { id: string; code: string; name_en: string; board_stage: string | null };
type Subject = { id: string; name_en: string };
type Mapping = { id: string; class_level_id: string; subject_id: string; weekly_periods: number };

const key = (classLevelId: string, subjectId: string) => `${classLevelId}:${subjectId}`;

export function PeriodsTable({
  campusId,
  sessionId,
  classLevels,
  subjects,
  mappings,
  weeklyPeriods,
}: {
  campusId: string;
  sessionId: string;
  classLevels: ClassLevel[];
  subjects: Subject[];
  mappings: Mapping[];
  weeklyPeriods: Record<string, number | null>;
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

  const totalOf = (c: string) => subjects.reduce((sum, s) => sum + valueOf(c, s.id), 0);
  const hasBellTimings = classLevels.some((c) => weeklyPeriods[c.id]);

  // Shares out the periods a class still has free this week among the empty subjects its stage usually studies.
  const fillTypical = () =>
    setDraft((d) => {
      const next = new Map(d);
      for (const c of classLevels) {
        const week = weeklyPeriods[c.id];
        const template = subjectTemplate(c);
        if (!week || !template) continue;
        const weightOf = (s: Subject) => template[templateName(s.name_en) ?? ''] ?? 0;
        const empty = subjects.filter((s) => weightOf(s) && !valueOf(c.id, s.id));
        const parts = spreadPeriods(empty.map(weightOf), week - totalOf(c.id));
        empty.forEach((s, i) => parts[i] && next.set(key(c.id, s.id), Math.min(12, parts[i])));
      }
      return next;
    });

  const add = (names: string[]) =>
    startTransition(async () => {
      const r = await addSubjects(names);
      if (r.error) return void toast.error(r.error);
      setNewSubject('');
      toast.success(names.length === 1 ? `${names[0]} added.` : 'Common subjects added. Press “Fill typical periods”, or type your own numbers.');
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

  const missingCommon = missingSubjects(classLevels, subjects.map((s) => s.name_en));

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
        {missingCommon.length > 0 && (
          <Button type="button" variant="outline" disabled={pending} onClick={() => add(missingCommon)} title={missingCommon.join(', ')} data-testid="add-common-subjects">
            Add common subjects ({missingCommon.length})
          </Button>
        )}
        {subjects.some((s) => templateName(s.name_en)) &&
          (hasBellTimings ? (
            <Button type="button" variant="ghost" disabled={pending} onClick={fillTypical} data-testid="fill-typical">
              Fill typical periods
            </Button>
          ) : (
            <p className="text-xs text-muted-foreground">
              Set your <Link href="/academic-setup/bell-templates" className="underline">school timings</Link> first to fill periods automatically.
            </p>
          ))}
      </div>

      <p className="text-xs text-muted-foreground">
        Typical subjects follow each class&apos;s stage: Drawing up to Class 5, General Knowledge until Class 3, Science and Social Studies from Class 4,
        and Physics, Chemistry and Biology in Classes 9 and 10. Leave a box empty if a class doesn&apos;t study that subject.
      </p>

      {subjects.length === 0 ? (
        <p className="text-sm text-muted-foreground">No subjects yet. Add the common ones with one click, or type your own above.</p>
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
                      className={cn('whitespace-nowrap p-2 text-center tabular-nums', week && total > week ? 'font-medium text-destructive' : 'text-muted-foreground')}
                      title={week && total > week ? `More than the ${week} periods in this class's week` : undefined}
                    >
                      {week ? `${total} / ${week}` : total}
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
