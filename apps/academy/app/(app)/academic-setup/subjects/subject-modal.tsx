'use client';

import { useState, useEffect, useTransition } from 'react';
import { toast } from 'sonner';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Field, FieldErrorsForm, useFieldErrors } from '@/components/ui/field-errors';
import { saveSubject, type SubjectInput } from './actions';
import { BookOpen, Sparkles, Check, FileCheck } from 'lucide-react';

export type SubjectItem = {
  id: string;
  code: string;
  name_en: string;
  subject_type: 'CORE' | 'ELECTIVE' | 'ADDITIONAL' | 'NON_EXAMINABLE';
  is_examinable: boolean;
  default_max_marks: number | null;
  is_active: boolean;
  needs_room_type: RoomNeed | null;
  double_periods: number;
};

type RoomNeed = 'SCIENCE_LAB' | 'COMPUTER_LAB' | 'HALL' | 'LIBRARY' | 'PRAYER_AREA' | 'CLASSROOM';
const ROOM_NEEDS: [RoomNeed | '', string][] = [
  ['', 'Its own classroom'],
  ['COMPUTER_LAB', 'Computer lab'],
  ['SCIENCE_LAB', 'Science lab'],
  ['HALL', 'Hall'],
  ['LIBRARY', 'Library'],
  ['PRAYER_AREA', 'Prayer area'],
];

export function SubjectModal({
  open,
  onClose,
  subject,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  subject?: SubjectItem | null;
  onSuccess?: () => void;
}) {
  const isEditing = !!subject;
  const [pending, startTransition] = useTransition();
  // Each problem goes under its own field (audit UX-08); the database's refusals stay in the toast.
  const fields = useFieldErrors();
  const fail = (name: string, message: string) => {
    const rest = fields.take({ error: message, fieldErrors: { [name]: message } });
    if (rest) toast.error(rest);
  };

  const [code, setCode] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [subjectType, setSubjectType] = useState<'CORE' | 'ELECTIVE' | 'ADDITIONAL' | 'NON_EXAMINABLE'>('CORE');
  const [isExaminable, setIsExaminable] = useState<boolean>(true);
  const [defaultMarks, setDefaultMarks] = useState<number | ''>(100);
  const [roomNeed, setRoomNeed] = useState<RoomNeed | ''>('');
  const [doubles, setDoubles] = useState(0);

  useEffect(() => {
    if (subject) {
      setCode(subject.code);
      setNameEn(subject.name_en);
      setSubjectType(subject.subject_type);
      setIsExaminable(subject.is_examinable);
      setDefaultMarks(subject.default_max_marks ?? '');
      setRoomNeed(subject.needs_room_type ?? '');
      setDoubles(subject.double_periods);
    } else {
      setCode('');
      setNameEn('');
      setSubjectType('CORE');
      setIsExaminable(true);
      setDefaultMarks(100);
      setRoomNeed('');
      setDoubles(0);
    }
  }, [subject, open]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (!code.trim()) {
      fail('code', 'Subject code is required (e.g. MTH, PHY, ENG).');
      return;
    }
    if (!nameEn.trim()) {
      fail('name_en', 'Subject name is required.');
      return;
    }

    const payload: SubjectInput = {
      id: subject?.id,
      code: code.trim().toUpperCase(),
      name_en: nameEn.trim(),
      subject_type: subjectType,
      is_examinable: isExaminable,
      default_max_marks: isExaminable && defaultMarks !== '' ? Number(defaultMarks) : null,
      needs_room_type: roomNeed || null,
      double_periods: doubles,
    };

    startTransition(async () => {
      const res = await saveSubject(payload);
      if (res.error) {
        const rest = fields.take(res);
        if (rest) toast.error(rest);
      } else {
        fields.reset();
        toast.success(
          isEditing
            ? `Subject "${nameEn}" updated successfully.`
            : `Subject "${nameEn}" added to catalog.`
        );
        onClose();
        if (onSuccess) onSuccess();
      }
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEditing ? `Edit Subject: ${subject.name_en}` : 'Add New Subject'}
      description="Configure subject code, title, curriculum classification, and examination defaults."
      size="lg"
    >
      <FieldErrorsForm fields={fields} onSubmit={handleSubmit} className="space-y-5 pt-2">
        {/* Code & Name Row */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="subjectCode" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Subject Code <span className="text-destructive">*</span>
            </Label>
            <Input
              id="subjectCode"
              name="code"
              placeholder="e.g. MTH"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              maxLength={10}
              disabled={pending}
              className="font-mono uppercase font-semibold"
              required
            />
            <p className="text-[11px] text-muted-foreground">Short code: 2 to 10 letters or numbers</p>
          </div>

          <div className="sm:col-span-2 space-y-1.5">
            <Label htmlFor="subjectName" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Subject Name (English) <span className="text-destructive">*</span>
            </Label>
            <Input
              id="subjectName"
              name="name_en"
              placeholder="e.g. Mathematics"
              value={nameEn}
              onChange={(e) => setNameEn(e.target.value)}
              disabled={pending}
              className="font-medium"
              required
            />
            <p className="text-[11px] text-muted-foreground">Full English title</p>
          </div>
        </div>

        {/* Subject Type Selection */}
        <div className="space-y-2">
          <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Curriculum Classification
          </Label>
          <div className="grid grid-cols-2 gap-2">
            {[
              { type: 'CORE' as const, label: 'Core Compulsory', desc: 'Required for all students in class' },
              { type: 'ELECTIVE' as const, label: 'Elective Option', desc: 'Choice between elective groups' },
              { type: 'ADDITIONAL' as const, label: 'Additional', desc: 'Supplementary subject' },
              { type: 'NON_EXAMINABLE' as const, label: 'Non-Examinable', desc: 'Co-curricular / non-graded' },
            ].map((opt) => (
              <button
                key={opt.type}
                type="button"
                onClick={() => {
                  setSubjectType(opt.type);
                  if (opt.type === 'NON_EXAMINABLE') {
                    setIsExaminable(false);
                    setDefaultMarks('');
                  }
                }}
                className={`p-3 rounded-lg border text-left transition-all ${
                  subjectType === opt.type
                    ? 'border-primary bg-primary/5 ring-1 ring-primary'
                    : 'border-border/60 hover:border-border hover:bg-muted/30'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">{opt.label}</span>
                  {subjectType === opt.type && <Check className="w-3.5 h-3.5 text-primary" />}
                </div>
                <p className="text-[11px] text-muted-foreground mt-0.5 leading-snug">{opt.desc}</p>
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="roomNeed" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Taught in
          </Label>
          <Field>
            <select
              id="roomNeed"
              name="needs_room_type"
              className="h-9 w-full rounded-md border bg-background px-3 text-sm"
              value={roomNeed}
              onChange={(e) => setRoomNeed(e.target.value as RoomNeed | '')}
              disabled={pending}
            >
              {ROOM_NEEDS.map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <p className="text-[11px] text-muted-foreground">The timetable books a free room of this kind for its lessons.</p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="doublePeriods" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Double periods a week
          </Label>
          <Field>
            <select
              id="doublePeriods"
              name="double_periods"
              className="h-9 w-full rounded-md border bg-background px-3 text-sm"
              value={doubles}
              onChange={(e) => setDoubles(Number(e.target.value))}
              disabled={pending}
            >
              <option value={0}>None, single periods only</option>
              <option value={1}>1 (two periods in a row, once a week)</option>
              <option value={2}>2</option>
              <option value={3}>3</option>
            </select>
          </Field>
          <p className="text-[11px] text-muted-foreground">For practicals. Autofill puts these lessons two in a row.</p>
        </div>

        {/* Examination Configuration */}
        <div className="rounded-lg border border-border/60 p-4 bg-muted/20 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-sm font-medium flex items-center gap-1.5">
                <FileCheck className="w-4 h-4 text-primary" />
                Examinable Subject
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Include this subject in term examinations, report cards, and grading sheets.
              </p>
            </div>
            <input aria-label="Examinable subject"
              type="checkbox"
              id="isExaminable"
              checked={isExaminable}
              onChange={(e) => {
                const checked = e.target.checked;
                setIsExaminable(checked);
                if (!checked) setDefaultMarks('');
                else if (defaultMarks === '') setDefaultMarks(100);
              }}
              className="w-4 h-4 text-primary rounded border-input focus:ring-primary"
            />
          </div>

          {isExaminable && (
            <div className="pt-2 border-t border-border/50">
              <div className="flex items-center justify-between gap-4">
                <div className="space-y-0.5">
                  <Label htmlFor="defaultMarks" className="text-xs font-semibold">
                    Default Maximum Marks
                  </Label>
                  <p className="text-[11px] text-muted-foreground">Standard marks for terms (can be customized per exam).</p>
                </div>
                <div className="w-32">
                  <Input
                    id="defaultMarks"
                    name="default_max_marks"
                    type="number"
                    min={1}
                    max={500}
                    value={defaultMarks}
                    onChange={(e) => setDefaultMarks(e.target.value === '' ? '' : Number(e.target.value))}
                    disabled={pending}
                    className="text-right font-medium"
                    placeholder="100"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2.5 pt-3 border-t">
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending} className="gap-1.5">
            {pending ? (
              'Saving...'
            ) : (
              <>
                <BookOpen className="w-4 h-4" />
                {isEditing ? 'Update Subject' : 'Add Subject'}
              </>
            )}
          </Button>
        </div>
      </FieldErrorsForm>
    </Modal>
  );
}
