'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { saveSectionTeachers, setTeacherDays } from './actions';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Modal } from '@/components/ui/modal';
import { dayName } from '@/lib/school-days';
import { cn } from '@/lib/utils';
import { SelectFinder } from '@/components/ui/select-finder';

export type Section = { id: string; label: string; className: string; classLevelId: string; subjectIds: string[] };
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
    if (changedRows.length && !window.confirm(`${section?.label} has ${changedRows.length} unsaved ${changedRows.length === 1 ? 'change' : 'changes'}. Leave without saving?`)) return;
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
          This class has no subjects yet. Add them in Subjects &amp; Periods.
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
              <SelectFinder />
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

/** One teacher for one subject across many classes: "Mr X teaches English in every section of Classes 6 to 8". */
export function BulkAssign({ sections, subjects, teachers }: { sections: Section[]; subjects: Option[]; teachers: Option[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [teacherId, setTeacherId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [classIds, setClassIds] = useState<string[]>([]);
  const withSubject = sections.filter((s) => s.subjectIds.includes(subjectId));
  const classes = [...new Map(withSubject.map((s) => [s.classLevelId, s.className])).entries()];
  const targets = withSubject.filter((s) => classIds.includes(s.classLevelId));

  const save = () =>
    startTransition(async () => {
      const r = await saveSectionTeachers({ sectionIds: targets.map((s) => s.id), rows: [{ subjectId, staffId: teacherId }] });
      if (r.error) return void toast.error(r.error);
      toast.success(`${teachers.find((t) => t.id === teacherId)?.label} teaches ${subjects.find((s) => s.id === subjectId)?.label} in ${targets.length} sections.`);
      setClassIds([]);
      router.refresh();
    });

  return (
    <div className="space-y-3" data-testid="bulk-assign">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="bulk-teacher">Teacher</Label>
          <select id="bulk-teacher" className={SELECT} value={teacherId} onChange={(e) => setTeacherId(e.target.value)}>
            <option value="">Choose a teacher…</option>
            {teachers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
          <SelectFinder />
        </div>
        <div className="space-y-1">
          <Label htmlFor="bulk-subject">Subject</Label>
          <select
            id="bulk-subject"
            className={SELECT}
            value={subjectId}
            onChange={(e) => {
              setSubjectId(e.target.value);
              setClassIds([]);
            }}
          >
            <option value="">Choose a subject…</option>
            {subjects
              .filter((s) => sections.some((x) => x.subjectIds.includes(s.id)))
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
          </select>
        </div>
      </div>
      {subjectId && (
        <fieldset className="flex flex-wrap items-center gap-3 text-sm">
          <legend className="mb-1 text-sm font-medium">In every section of</legend>
          <label className="flex items-center gap-1.5 font-medium">
            <input
              type="checkbox"
              checked={classes.length > 0 && classIds.length === classes.length}
              onChange={(e) => setClassIds(e.target.checked ? classes.map(([id]) => id) : [])}
            />
            All classes
          </label>
          {classes.map(([id, name]) => (
            <label key={id} className="flex items-center gap-1.5">
              <input type="checkbox" checked={classIds.includes(id)} onChange={(e) => setClassIds(e.target.checked ? [...classIds, id] : classIds.filter((x) => x !== id))} />
              {name}
            </label>
          ))}
        </fieldset>
      )}
      <Button onClick={save} disabled={pending || !teacherId || targets.length === 0} data-testid="bulk-assign-save">
        {pending ? 'Saving…' : targets.length ? `Give to ${targets.length} sections` : 'Save'}
      </Button>
    </div>
  );
}

/** The days a part-time teacher comes in. Autofill only gives them lessons on these days. */
export function TeacherDays({ userId, name, schoolDays, days }: { userId: string; name: string; schoolDays: number[]; days: number[] | null }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<number[]>(days ?? schoolDays);
  const partTime = days !== null && schoolDays.some((d) => !days.includes(d));

  const save = () =>
    startTransition(async () => {
      const r = await setTeacherDays(userId, schoolDays.every((d) => picked.includes(d)) ? null : picked);
      if (r.error) return void toast.error(r.error);
      toast.success(`${name}'s days saved.`);
      setOpen(false);
      router.refresh();
    });

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setPicked(days ?? schoolDays);
          setOpen(true);
        }}
        className="ml-1 text-xs text-muted-foreground underline hover:text-foreground"
        data-testid={`teacher-days-${name.replace(/\s+/g, '-')}`}
      >
        {partTime ? days!.map((d) => dayName(d).slice(0, 3)).join(', ') : 'every day'}
      </button>
      {open && (
        <Modal open onClose={() => setOpen(false)} title={`Days ${name} teaches`} description="The timetable only gives them lessons on these days.">
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {schoolDays.map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={picked.includes(d)}
                  onClick={() => setPicked(picked.includes(d) ? picked.filter((x) => x !== d) : [...picked, d].sort())}
                  className={cn('rounded-full border px-3 py-1 text-sm', picked.includes(d) ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}
                >
                  {dayName(d)}
                </button>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button onClick={save} disabled={pending || picked.length === 0} data-testid="save-teacher-days">
                {pending ? 'Saving…' : 'Save'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
