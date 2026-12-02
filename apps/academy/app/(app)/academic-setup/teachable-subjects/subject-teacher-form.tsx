'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { assignSubjectTeacher } from './actions';

type Option = { id: string; label: string };
export type SubjectTeacherRow = { id: string; section: string; subject: string; teacher: string };

const SELECT = 'h-9 w-full rounded-md border bg-background px-2 text-sm';

export function SubjectTeacherForm({
  sections,
  subjects,
  teachers,
  rows,
}: {
  sections: Option[];
  subjects: Option[];
  teachers: Option[];
  rows: SubjectTeacherRow[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [sectionId, setSectionId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [staffId, setStaffId] = useState('');

  const onAssign = () =>
    startTransition(async () => {
      const r = await assignSubjectTeacher({ sectionId, subjectId, staffId });
      if (r.error) return void toast.error(r.error);
      toast.success(r.warning ?? 'Subject teacher assigned.');
      setSubjectId('');
      router.refresh();
    });

  return (
    <Card id="subject-teachers" data-testid="subject-teachers">
      <CardHeader>
        <CardTitle className="text-base">Subject teachers</CardTitle>
        <CardDescription>
          Who teaches each subject in each section. A teacher sees their sections and subjects in Homework, Lesson Plans and Mark Entry from here.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
          <div className="space-y-1">
            <Label htmlFor="st-section">Section</Label>
            <select id="st-section" className={SELECT} value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
              <option value="">Choose a section</option>
              {sections.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="st-subject">Subject</Label>
            <select id="st-subject" className={SELECT} value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
              <option value="">Choose a subject</option>
              {subjects.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="st-teacher">Teacher</Label>
            <select id="st-teacher" className={SELECT} value={staffId} onChange={(e) => setStaffId(e.target.value)}>
              <option value="">Choose a teacher</option>
              {teachers.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <Button type="button" disabled={pending} onClick={onAssign}>
            {pending ? 'Assigning…' : 'Assign'}
          </Button>
        </div>
        {teachers.length === 0 && <p className="text-sm text-muted-foreground">No teachers have signed in yet. A teacher appears here once they accept their invitation.</p>}
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No subject teachers assigned yet.</p>
        ) : (
          <ul className="divide-y rounded-md border text-sm">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap justify-between gap-2 p-2">
                <span>
                  {r.section} · {r.subject}
                </span>
                <span className="text-muted-foreground">{r.teacher}</span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
