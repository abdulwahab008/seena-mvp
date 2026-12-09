'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { saveSectionTeachers } from './actions';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';

export type Section = { id: string; label: string; classLevelId: string; subjectIds: string[] };
export type Option = { id: string; label: string };
/** Current teacher per section and subject: `${sectionId}|${subjectId}` → staff user id. */
export type Current = Record<string, string>;

const SELECT = 'h-10 w-full rounded-md border bg-background px-2 text-sm';

export function SectionTeachersGrid({ sections, subjects, teachers, current, canEdit }: { sections: Section[]; subjects: Option[]; teachers: Option[]; current: Current; canEdit: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [sectionId, setSectionId] = useState(sections[0]?.id ?? '');
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [copyTo, setCopyTo] = useState<string[]>([]);
  const section = sections.find((s) => s.id === sectionId);
  const subjectName = useMemo(() => new Map(subjects.map((s) => [s.id, s.label])), [subjects]);
  const rows = (section?.subjectIds ?? []).map((id) => ({ id, name: subjectName.get(id) ?? 'Subject' })).sort((a, b) => a.name.localeCompare(b.name));
  const siblings = sections.filter((s) => s.id !== sectionId && s.classLevelId === section?.classLevelId);
  const valueOf = (subjectId: string) => edits[subjectId] ?? current[`${sectionId}|${subjectId}`] ?? '';
  const changedRows = rows.filter((r) => edits[r.id] !== undefined && edits[r.id] !== (current[`${sectionId}|${r.id}`] ?? ''));
  const assigned = rows.filter((r) => valueOf(r.id)).length;

  const pick = (id: string) => {
    setSectionId(id);
    setEdits({});
    setCopyTo([]);
  };

  const save = () =>
    startTransition(async () => {
      if (changedRows.length) {
        const r = await saveSectionTeachers({ sectionIds: [sectionId], rows: changedRows.map((x) => ({ subjectId: x.id, staffId: valueOf(x.id) || null })) });
        if (r.error) return void toast.error(r.error);
      }
      // The other sections get this section's teachers; a subject left empty here keeps their own teacher.
      const filled = rows.filter((x) => valueOf(x.id));
      if (copyTo.length && filled.length) {
        const c = await saveSectionTeachers({ sectionIds: copyTo, rows: filled.map((x) => ({ subjectId: x.id, staffId: valueOf(x.id) })) });
        if (c.error) return void toast.error(c.error);
      }
      toast.success(`Saved${copyTo.length ? ` for ${copyTo.length + 1} sections` : ''}.`);
      setEdits({});
      setCopyTo([]);
      router.refresh();
    });

  if (sections.length === 0) return <p className="text-sm text-muted-foreground">No sections yet. Add classes and sections first.</p>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-4">
        <div className="w-64 space-y-1">
          <Label htmlFor="grid-section">Class and section</Label>
          <select id="grid-section" className={SELECT} value={sectionId} onChange={(e) => pick(e.target.value)} data-testid="grid-section">
            {sections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        <p className="pb-2 text-sm text-muted-foreground">
          {assigned} of {rows.length} subjects have a teacher
        </p>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-md border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          This class has no subjects yet. Add them under Subjects &amp; Periods.
        </p>
      ) : (
        <div className="divide-y rounded-md border" data-testid="section-teacher-grid">
          {rows.map((r) => (
            <div key={r.id} className="grid grid-cols-[1fr_minmax(12rem,18rem)] items-center gap-3 px-4 py-2">
              <span className="text-sm font-medium">{r.name}</span>
              <select
                aria-label={`Teacher for ${r.name}`}
                className={SELECT}
                value={valueOf(r.id)}
                disabled={!canEdit || pending}
                onChange={(e) => setEdits({ ...edits, [r.id]: e.target.value })}
              >
                <option value="">No teacher yet</option>
                {teachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>
      )}

      {canEdit && rows.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {siblings.length > 0 ? (
            <fieldset className="flex flex-wrap items-center gap-3 text-sm">
              <legend className="sr-only">Copy to other sections</legend>
              <span className="text-muted-foreground">Also give these teachers to</span>
              {siblings.map((s) => (
                <label key={s.id} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={copyTo.includes(s.id)}
                    onChange={(e) => setCopyTo(e.target.checked ? [...copyTo, s.id] : copyTo.filter((x) => x !== s.id))}
                  />
                  {s.label}
                </label>
              ))}
            </fieldset>
          ) : (
            <span />
          )}
          <Button onClick={save} disabled={pending || (changedRows.length === 0 && copyTo.length === 0)} data-testid="save-section-teachers">
            {pending ? 'Saving…' : 'Save teachers'}
          </Button>
        </div>
      )}
    </div>
  );
}
