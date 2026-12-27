'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm, Controller } from 'react-hook-form';
import type { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { upsertTimetableSlot, clearTimetableSlot, getSlotPrefill, publishTimetable, cloneTimetableVersion, createParallelGroup, moveTimetableLesson, deleteTimetableDraft } from './actions';
import { Modal } from '@/components/ui/modal';
import { upsertTimetableSlotSchema, publishTimetableSchema, type UpsertTimetableSlotInput, type PublishTimetableInput } from '@/lib/validation/academic-setup';
import { TimetableRealtimeRefresher } from './timetable-realtime-refresher';
import { Button } from '@/components/ui/button';
import { PrintButton } from '@/components/print-button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DatePicker } from '@/components/ui/date-picker';
import { cn } from '@/lib/utils';
import { todayPk } from '@/lib/dates';
import { dayName, lessonDays } from '@/lib/school-days';
import { PersonPicker } from '@/components/ui/person-picker';

type Weekday = { value: number; label: string };

const NONE = '__none__';

type Version = {
  id: string;
  name: string;
  shift: string;
  status: string;
  version_no: number;
  effective_from: string | null;
  effective_to: string | null;
  warning_count: number;
};
type Section = { id: string; name: string; class_level: { name_en: string; code: string } | null };
type Subject = { id: string; code: string; name_en: string };
type Room = { id: string; code: string; name: string };
type Staff = { user_id: string; full_name: string };
export type RoomWarning = { room_id: string; weekday: number; period_no: number; total_students: number; room_capacity: number };
type SelectedCell = { weekday: number; periodNo: number; subjectId: string; staffId?: string; roomId?: string };
/** Where each teacher already teaches in this timetable, so the editor can mark them busy. */
export type BusyTeacher = { staff_id: string; section_id: string; weekday: number; period_no: number; label: string };

export type SlotRow = {
  id: string;
  weekday: number;
  period_no: number;
  subject_id: string;
  staff_id: string | null;
  room_id: string | null;
  elective_bucket: number | null;
  parallel_group_id: string | null;
  subject: { code: string; name_en: string } | null;
  room: { code: string } | null;
};

function VersionSectionPicker({
  versions,
  selectedVersionId,
  sections,
  selectedSectionId,
}: {
  versions: Version[];
  selectedVersionId: string;
  sections: Section[];
  selectedSectionId: string | null;
}) {
  const router = useRouter();

  return (
    <div className="flex flex-wrap items-end gap-3">
      {versions.length > 1 && (
      <div className="flex flex-col gap-1">
        <Label htmlFor="version-picker">Timetable</Label>
        <select
          id="version-picker"
          data-testid="version-picker"
          className="h-9 w-full rounded-md border px-3 text-sm"
          value={selectedVersionId}
          onChange={(e) => router.push(`/academic-setup/timetable?version=${e.target.value}${selectedSectionId ? `&section=${selectedSectionId}` : ''}`)}
        >
          {versions.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name} · {v.status === 'DRAFT' ? 'Draft' : v.status === 'PUBLISHED' ? 'Published' : 'Old'}
            </option>
          ))}
        </select>
      </div>
      )}
      <div className="flex flex-col gap-1">
        <Label htmlFor="section-picker">Class</Label>
        <select
          id="section-picker"
          data-testid="section-picker"
          className="h-9 min-w-48 rounded-md border px-3 text-sm"
          value={selectedSectionId ?? ''}
          onChange={(e) => router.push(`/academic-setup/timetable?version=${selectedVersionId}&section=${e.target.value}`)}
        >
          {sections.map((s) => (
            <option key={s.id} value={s.id}>
              {s.class_level?.name_en ?? s.class_level?.code} · {s.name}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

function WriteSlotForm({
  versionId,
  sectionId,
  subjects,
  rooms,
  staff,
  slots,
  periodNos = [],
  cell,
  weekdays,
  busy,
}: {
  busy: BusyTeacher[];
  weekdays: Weekday[];
  versionId: string;
  sectionId: string;
  subjects: Subject[];
  rooms: Room[];
  staff: Staff[];
  slots: SlotRow[];
  periodNos?: number[];
  cell: SelectedCell | null;
}) {
  const [pending, startTransition] = useTransition();
  const [needsOverride, setNeedsOverride] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [isElective, setIsElective] = useState(false);
  const [electiveBucket, setElectiveBucket] = useState('');
  const {
    register,
    control,
    handleSubmit,
    setValue,
    watch,
    reset,
    formState: { errors },
  } = useForm<z.input<typeof upsertTimetableSlotSchema>, unknown, UpsertTimetableSlotInput>({
    resolver: zodResolver(upsertTimetableSlotSchema),
    defaultValues: { weekday: weekdays[0]?.value ?? 1, periodNo: 1, subjectId: '', staffId: undefined, roomId: undefined },
  });

  const formRef = useRef<HTMLFormElement>(null);
  const prefillRequest = useRef(0);
  const [loadingDefaults, setLoadingDefaults] = useState(false);
  useEffect(() => {
    prefillRequest.current++;
    setLoadingDefaults(false);
    if (!cell) return;
    reset({ weekday: cell.weekday, periodNo: cell.periodNo, subjectId: cell.subjectId, staffId: cell.staffId, roomId: cell.roomId });
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [cell, reset]);

  const weekday = watch('weekday');
  const periodNo = watch('periodNo');
  // AC2: an elective block already started at this exact cell (by an
  // earlier save) is joined automatically — its own bucket is reused, and
  // a second "create" never happens for the same period.
  const existingGroup = slots.find((s) => s.weekday === weekday && s.period_no === Number(periodNo) && s.parallel_group_id);
  const effectiveIsElective = isElective || !!existingGroup;

  // Moving to a different cell drops the manual elective toggle — the
  // target cell's own existingGroup (if any) takes over from there.
  useEffect(() => {
    setIsElective(false);
    setElectiveBucket('');
  }, [weekday, periodNo]);

  // Clear the old defaults at once. Picking the previous room again must
  // count as an explicit selection even when the new defaults arrive late.
  const staffTouchedRef = useRef(false);
  const roomTouchedRef = useRef(false);

  const onSubjectChange = async (subjectId: string) => {
    const request = ++prefillRequest.current;
    setValue('subjectId', subjectId);
    setValue('staffId', undefined);
    setValue('roomId', undefined);
    setNeedsOverride(false);
    setOverrideReason('');
    staffTouchedRef.current = false;
    roomTouchedRef.current = false;
    setLoadingDefaults(!!subjectId);
    if (!subjectId) return;
    const prefill = await getSlotPrefill(sectionId, subjectId).catch(() => null);
    if (request !== prefillRequest.current) return;
    setLoadingDefaults(false);
    if (!prefill) {
      toast.warning('Could not load defaults. Check the teacher and room before saving.');
      return;
    }
    if (!staffTouchedRef.current) setValue('staffId', prefill?.staffId ?? undefined);
    if (!roomTouchedRef.current) setValue('roomId', prefill?.roomId ?? undefined);
  };

  const onSubmit = handleSubmit((values) => {
    if (loadingDefaults || pending) return;
    // A period the bell timings don't have was saved and showed up as an extra row.
    if (periodNos.length > 0 && !periodNos.includes(Number(values.periodNo))) {
      toast.error(`The school day has periods ${periodNos[0]} to ${periodNos[periodNos.length - 1]}. Change School Timings to add more.`);
      return;
    }
    const bucket = existingGroup?.elective_bucket ?? Number(electiveBucket);

    startTransition(async () => {
      let groupId = existingGroup?.parallel_group_id ?? null;
      if (effectiveIsElective && !groupId) {
        const created = await createParallelGroup(versionId, sectionId, values.weekday, values.periodNo, bucket);
        if (created.error) {
          toast.error(created.error);
          return;
        }
        groupId = created.groupId;
      }

      const fd = new FormData();
      fd.set('weekday', String(values.weekday));
      fd.set('periodNo', String(values.periodNo));
      fd.set('subjectId', values.subjectId);
      if (values.staffId) fd.set('staffId', values.staffId);
      if (values.roomId) fd.set('roomId', values.roomId);
      if (needsOverride && overrideReason.trim()) fd.set('overrideReason', overrideReason.trim());
      if (effectiveIsElective && groupId) {
        // An alternate pair's block (Islamiyat with Ethics) has no elective group.
        if (!existingGroup || existingGroup.elective_bucket !== null) fd.set('electiveBucket', String(bucket));
        fd.set('parallelGroupId', groupId);
      }

      const result = await upsertTimetableSlot(versionId, sectionId, { error: null }, fd);
      if (result.error === 'TEACH_SCOPE_VIOLATION') {
        setNeedsOverride(true);
        toast.error("This teacher is not set to teach this subject in this class. Give a reason, or choose another teacher.");
      } else if (result.error) {
        toast.error(result.error);
      } else {
        toast.success('Period saved.');
        setNeedsOverride(false);
        setOverrideReason('');
        setIsElective(false);
        setElectiveBucket('');
        reset({ weekday: values.weekday, periodNo: values.periodNo, subjectId: '', staffId: undefined, roomId: undefined });
      }
    });
  });

  return (
    <form ref={formRef} onSubmit={onSubmit} className="grid grid-cols-2 gap-3 rounded-lg border bg-card p-4 md:grid-cols-5" data-testid="write-slot-form" noValidate>
      <p className="col-span-full text-sm font-medium">
        {dayName(Number(weekday))}, period {periodNo}
        <span className="ms-2 font-normal text-muted-foreground">Click any period in the grid above to change it here.</span>
      </p>
      <div className="space-y-1">
        <Label htmlFor="slot-weekday">Day</Label>
        <Controller
          control={control}
          name="weekday"
          render={({ field }) => (
            <Select value={String(field.value)} onValueChange={(v) => field.onChange(Number(v))}>
              <SelectTrigger id="slot-weekday" data-testid="slot-weekday-trigger">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {weekdays.map((w) => (
                  <SelectItem key={w.value} value={String(w.value)}>
                    {w.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="slot-period">Period</Label>
        <Input id="slot-period" type="number" min={1} data-testid="slot-period-input" {...register('periodNo')} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="slot-subject">Subject</Label>
        <Controller
          control={control}
          name="subjectId"
          render={({ field }) => (
            <Select value={field.value || NONE} onValueChange={(v) => onSubjectChange(v === NONE ? '' : v)}>
              <SelectTrigger id="slot-subject" data-testid="slot-subject-trigger">
                <SelectValue placeholder="Choose subject" />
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
        <Label htmlFor="slot-staff">Teacher</Label>
        <Controller
          control={control}
          name="staffId"
          render={({ field }) => (
            <PersonPicker
              id="slot-staff"
              data-testid="slot-staff-trigger"
              value={field.value || NONE}
              onValueChange={(v) => {
                staffTouchedRef.current = true;
                setNeedsOverride(false);
                setOverrideReason('');
                field.onChange(v === NONE ? undefined : v);
              }}
              placeholder="None"
              options={[
                { value: NONE, label: 'None' },
                ...staff.map((s) => {
                  const elsewhere = busy.find((b) => b.staff_id === s.user_id && b.weekday === Number(weekday) && b.period_no === Number(periodNo));
                  return {
                    value: s.user_id,
                    label: s.full_name,
                    hint: elsewhere ? <span className="text-muted-foreground"> (busy: {elsewhere.label})</span> : undefined,
                  };
                }),
              ]}
            />
          )}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="slot-room">Room</Label>
        <Controller
          control={control}
          name="roomId"
          render={({ field }) => (
            <Select
              value={field.value || NONE}
              onValueChange={(v) => {
                roomTouchedRef.current = true;
                field.onChange(v === NONE ? undefined : v);
              }}
            >
              <SelectTrigger id="slot-room" data-testid="slot-room-trigger">
                <SelectValue placeholder="None" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>None</SelectItem>
                {rooms.map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {r.name} ({r.code})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
      </div>
      <div className="col-span-full flex flex-wrap items-end gap-3 text-sm text-muted-foreground">
        <div className="flex items-center gap-2">
          <input
            id="slot-is-elective"
            type="checkbox"
            data-testid="slot-elective-toggle"
            checked={effectiveIsElective}
            disabled={!!existingGroup}
            onChange={(e) => setIsElective(e.target.checked)}
          />
          <Label htmlFor="slot-is-elective" className="font-normal">Students split into groups this period (electives)</Label>
        </div>
        {effectiveIsElective && (
          <div className="space-y-1">
            <Label htmlFor="slot-elective-bucket">Group number</Label>
            <Input
              id="slot-elective-bucket"
              type={existingGroup?.elective_bucket === null ? 'text' : 'number'}
              min={1}
              data-testid="slot-elective-bucket-input"
              value={existingGroup ? String(existingGroup.elective_bucket ?? 'Alternate subjects') : electiveBucket}
              disabled={!!existingGroup}
              onChange={(e) => setElectiveBucket(e.target.value)}
            />
          </div>
        )}
      </div>
      {needsOverride && (
        <div className="col-span-full space-y-1 rounded-md border border-warning bg-warning-muted p-3">
          <Label htmlFor="slot-override-reason" className="text-foreground">
            This teacher is not set to teach this subject in this class. Give a reason, or change the teacher above.
          </Label>
          <Input
            id="slot-override-reason"
            data-testid="slot-override-reason-input"
            placeholder="e.g. covering until a new teacher joins"
            value={overrideReason}
            onChange={(e) => setOverrideReason(e.target.value)}
          />
        </div>
      )}
      <Button type="submit" disabled={pending || loadingDefaults} data-testid="save-slot-button" className="col-span-full w-fit">
        {loadingDefaults ? 'Loading defaults…' : pending ? 'Saving…' : needsOverride ? 'Save anyway' : 'Save'}
      </Button>
    </form>
  );
}

function PublishVersionForm({ versionId }: { versionId: string }) {
  const [pending, startTransition] = useTransition();
  const [needsOverride, setNeedsOverride] = useState(false);
  const {
    register,
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<PublishTimetableInput>({
    resolver: zodResolver(publishTimetableSchema),
    defaultValues: { effectiveFrom: todayPk(), overrideReason: '' },
  });

  const onSubmit = handleSubmit((values) => {
    const fd = new FormData();
    fd.set('effectiveFrom', values.effectiveFrom);
    if (needsOverride && values.overrideReason?.trim()) fd.set('overrideReason', values.overrideReason.trim());

    startTransition(async () => {
      const result = await publishTimetable(versionId, { error: null }, fd);
      if (result.error?.startsWith('QUOTA_SHORTFALL')) {
        setNeedsOverride(true);
        toast.error("Some subjects do not have all their periods yet.");
      } else if (result.error) {
        toast.error(result.error);
      } else {
        toast.success('Timetable published.');
        setNeedsOverride(false);
      }
    });
  });

  return (
    <form onSubmit={onSubmit} className="flex flex-wrap items-end gap-3 rounded-lg border border-info/30 bg-info-muted p-4" data-testid="publish-version-form">
      <div className="w-full">
        <p className="font-medium text-info">Ready? Publish this timetable</p>
        <p className="text-sm text-info">Teachers, students and parents see it from the date you choose. You can still make changes later.</p>
      </div>
      <div className="space-y-1">
        <Label htmlFor="publish-effective-from">Starts from</Label>
        <Controller
          control={control}
          name="effectiveFrom"
          render={({ field }) => (
            <DatePicker
              id="publish-effective-from"
              name="effectiveFrom"
              value={field.value}
              onChange={field.onChange}
              onBlur={field.onBlur}
              placeholder="Starts from"
              data-testid="publish-effective-from-input"
            />
          )}
        />
        {errors.effectiveFrom && <p className="text-xs text-destructive">{errors.effectiveFrom.message}</p>}
      </div>
      {needsOverride && (
        <div className="w-full space-y-1 rounded-md border border-warning bg-warning-muted p-3">
          <p className="text-sm text-foreground" data-testid="quota-shortfall-message">
            Some subjects have fewer periods than planned. They are listed under “Periods still to place” above.
          </p>
          <Label htmlFor="publish-override-reason" className="text-foreground">
            Publish anyway — give a reason (at least 10 characters)
          </Label>
          <Input
            id="publish-override-reason"
            data-testid="publish-override-reason-input"
            placeholder="e.g. a new teacher joins next week"
            {...register('overrideReason')}
          />
        </div>
      )}
      <Button type="submit" disabled={pending} data-testid="publish-button">
        {pending ? 'Publishing…' : needsOverride ? 'Publish anyway' : 'Publish timetable'}
      </Button>
    </form>
  );
}

function CloneVersionButton({ versionId, sectionId }: { versionId: string; sectionId: string | null }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const onClick = () => {
    startTransition(async () => {
      const result = await cloneTimetableVersion(versionId);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success('A new draft copy is ready to change.');
      router.push(`/academic-setup/timetable?version=${result.newVersionId}${sectionId ? `&section=${sectionId}` : ''}`);
    });
  };
  return (
    <Button type="button" variant="outline" onClick={onClick} disabled={pending} data-testid="clone-version-button">
      {pending ? 'Copying…' : 'Make changes'}
    </Button>
  );
}

function ClearSlotButton({ versionId, sectionId, weekday, periodNo }: { versionId: string; sectionId: string; weekday: number; periodNo: number }) {
  const [pending, startTransition] = useTransition();
  const onClick = () => {
    startTransition(async () => {
      const result = await clearTimetableSlot(versionId, sectionId, weekday, periodNo, { error: null }, new FormData());
      if (result.error) toast.error(result.error);
      else toast.success('Period cleared.');
    });
  };
  return (
    <button
      type="button"
      disabled={pending}
      onClick={onClick}
      data-testid={`clear-slot-${weekday}-${periodNo}`}
      className="text-xs text-muted-foreground underline hover:text-destructive"
    >
      Clear
    </button>
  );
}

function DeleteDraftButton({ versionId, name }: { versionId: string; name: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const remove = () =>
    startTransition(async () => {
      const r = await deleteTimetableDraft(versionId);
      if (r.error) return void toast.error(r.error);
      setOpen(false);
      toast.success('Draft deleted.');
      router.push('/academic-setup/timetable');
    });
  return (
    <>
      <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)} data-testid="delete-draft">
        Delete draft
      </Button>
      {open && (
        <Modal open onClose={() => setOpen(false)} title={`Delete "${name}"?`} description="Every lesson in this draft is removed. Published timetables are not touched.">
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={remove} disabled={pending} data-testid="confirm-delete-draft">
              Delete draft
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}

export function TimetableGrid({
  toolbar,
  versions,
  selectedVersionId,
  sections,
  selectedSectionId,
  subjects,
  rooms,
  staff,
  slots,
  roomWarnings,
  isDraft,
  periodTimes = [],
  dayPeriods,
  days,
  busy = [],
}: {
  busy?: BusyTeacher[];
  days: number[];
  toolbar?: React.ReactNode;
  versions: Version[];
  selectedVersionId: string;
  sections: Section[];
  selectedSectionId: string | null;
  subjects: Subject[];
  rooms: Room[];
  staff: Staff[];
  slots: SlotRow[];
  roomWarnings: RoomWarning[];
  isDraft: boolean;
  periodTimes?: { periodNo: number; start: string; end: string }[];
  dayPeriods?: Record<number, { periodNo: number; start: string; end: string }[]>;
}) {
  const [cell, setCell] = useState<SelectedCell | null>(null);
  const [moving, setMoving] = useState<{ weekday: number; periodNo: number; name: string } | null>(null);
  const [movePending, startMove] = useTransition();
  const moveTo = (weekday: number, periodNo: number) => {
    const from = moving!;
    setMoving(null);
    if (from.weekday === weekday && from.periodNo === periodNo) return;
    startMove(async () => {
      const r = await moveTimetableLesson(selectedVersionId, selectedSectionId!, from, { weekday, periodNo });
      if (r.error) toast.error(r.error);
      else toast.success(r.swapped ? 'Lessons swapped.' : 'Lesson moved.');
    });
  };
  // Lessons already on a day the school has since dropped stay visible, so they can be moved.
  const weekdays = lessonDays(days, slots.map((s) => s.weekday)).map((value) => ({ value, label: dayName(value) }));
  const basePeriods = periodTimes.length > 0 ? periodTimes.map((p) => p.periodNo) : Array.from({ length: 8 }, (_, i) => i + 1);
  const periods = Array.from(new Set([...basePeriods, ...Object.values(dayPeriods ?? {}).flat().map((p) => p.periodNo), ...slots.map((s) => s.period_no)])).sort((a, b) => a - b);
  const dayHas = (weekday: number, periodNo: number) => !dayPeriods?.[weekday] || dayPeriods[weekday]!.some((p) => p.periodNo === periodNo);
  // A day on its own timing (a shorter Friday) shows its own times where they differ from the row's.
  const ownTime = (weekday: number, periodNo: number) => {
    const t = dayPeriods?.[weekday]?.find((p) => p.periodNo === periodNo);
    const row = timeOf(periodNo);
    return t && (t.start !== row?.start || t.end !== row?.end) ? `${t.start}–${t.end}` : null;
  };
  const timeOf = (periodNo: number) => periodTimes.find((p) => p.periodNo === periodNo);
  const slotsAt = (weekday: number, periodNo: number) => slots.filter((s) => s.weekday === weekday && s.period_no === periodNo);
  const outside = slots.filter((s) => !dayHas(s.weekday, s.period_no));
  const roomWarningFor = (roomId: string | null, weekday: number, periodNo: number) =>
    roomId ? roomWarnings.find((w) => w.room_id === roomId && w.weekday === weekday && w.period_no === periodNo) : undefined;
  const teacherName = (id: string | null) => (id ? staff.find((t) => t.user_id === id)?.full_name : undefined);
  const selectedVersion = versions.find((v) => v.id === selectedVersionId);
  const printedClass = sections.find((s) => s.id === selectedSectionId);
  const pick = (weekday: number, periodNo: number) => {
    const existing = slots.find((s) => s.weekday === weekday && s.period_no === periodNo && !s.parallel_group_id);
    setCell({ weekday, periodNo, subjectId: existing?.subject_id ?? '', staffId: existing?.staff_id ?? undefined, roomId: existing?.room_id ?? undefined });
  };

  return (
    <div className="space-y-4">
      <TimetableRealtimeRefresher versionId={selectedVersionId} />
      <h2 className="hidden text-lg font-semibold print:block">
        Timetable: {printedClass?.class_level?.name_en ?? printedClass?.class_level?.code} {printedClass?.name}
        {isDraft && ' (draft)'}
      </h2>
      <div className="flex flex-wrap items-end justify-between gap-3 print:hidden">
        <VersionSectionPicker versions={versions} selectedVersionId={selectedVersionId} sections={sections} selectedSectionId={selectedSectionId} />
        {selectedVersion && (
          <div className="flex items-center gap-3">
            {slots.length > 0 && <PrintButton />}
            <p className="text-sm text-muted-foreground" data-testid="version-info">
              {selectedVersion.status === 'DRAFT'
                ? 'Draft: only you can see it until you publish'
                : selectedVersion.status === 'PUBLISHED'
                  ? `Published, in use from ${selectedVersion.effective_from}${selectedVersion.effective_to ? ` to ${selectedVersion.effective_to}` : ''}`
                  : `Old timetable, used ${selectedVersion.effective_from} to ${selectedVersion.effective_to ?? 'now'}`}
              {selectedVersion.status !== 'DRAFT' && selectedVersion.warning_count > 0 && ` · ${selectedVersion.warning_count} warnings`}
            </p>
            {selectedVersion.status !== 'DRAFT' && <CloneVersionButton versionId={selectedVersionId} sectionId={selectedSectionId} />}
            {selectedVersion.status === 'DRAFT' && <DeleteDraftButton versionId={selectedVersionId} name={selectedVersion.name} />}
          </div>
        )}
      </div>

      {toolbar && <div className="print:hidden">{toolbar}</div>}

      {moving && (
        <p className="flex flex-wrap items-center gap-2 rounded-md border border-primary/40 bg-primary/5 p-3 text-sm" data-testid="move-banner">
          Click the period to move {moving.name} ({dayName(moving.weekday)} period {moving.periodNo}) to. Clicking another lesson swaps the two.
          <Button size="sm" variant="ghost" onClick={() => setMoving(null)}>
            Cancel
          </Button>
        </p>
      )}

      {selectedSectionId && outside.length > 0 && (
        <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive print:hidden" data-testid="outside-timing">
          {outside.length === 1 ? '1 lesson is' : `${outside.length} lessons are`} in a period its day no longer has (
          {outside.map((s) => `${dayName(s.weekday)} ${s.period_no}`).join(', ')}). {isDraft ? 'Move or clear them.' : 'Click “Make changes” to move them.'}
        </p>
      )}

      {!selectedSectionId ? (
        <p className="text-sm text-muted-foreground">No classes found. Add classes and sections first.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card print:overflow-visible">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th scope="col" className="p-2 text-start font-medium">Period</th>
                {weekdays.map((w) => (
                  <th scope="col" key={w.value} className="p-2 text-start font-medium">
                    {w.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {periods.map((periodNo) => (
                <tr key={periodNo} className="border-b last:border-0">
                  <td className="p-2 font-medium text-muted-foreground">
                    {periodNo}
                    {timeOf(periodNo) && (
                      <span className="block text-xs font-normal">
                        {timeOf(periodNo)!.start}–{timeOf(periodNo)!.end}
                      </span>
                    )}
                  </td>
                  {weekdays.map((w) => {
                    const cellSlots = slotsAt(w.value, periodNo);
                    const selected = cell?.weekday === w.value && cell.periodNo === periodNo;
                    // A period this day's timing does not have. A lesson left there stays visible so it can be moved.
                    if (!dayHas(w.value, periodNo) && cellSlots.length === 0) {
                      return (
                        <td
                          key={w.value}
                          data-testid={`grid-cell-${w.value}-${periodNo}`}
                          data-no-period=""
                          title={`${w.label} has no period ${periodNo}`}
                          className="bg-muted/40 p-2 text-center text-xs text-muted-foreground"
                        >
                          —
                        </td>
                      );
                    }
                    return (
                      <td
                        key={w.value}
                        data-testid={`grid-cell-${w.value}-${periodNo}`}
                        onClick={isDraft && !movePending ? () => (moving ? moveTo(w.value, periodNo) : pick(w.value, periodNo)) : undefined}
                        className={cn(
                          'p-2 align-top',
                          isDraft && 'cursor-pointer hover:bg-muted/50',
                          !dayHas(w.value, periodNo) && 'bg-destructive/10',
                          selected && 'bg-primary/10 ring-2 ring-inset ring-primary',
                        )}
                        title={dayHas(w.value, periodNo) ? undefined : `${w.label} has no period ${periodNo}`}
                      >
                        {ownTime(w.value, periodNo) && (
                          <p className="mb-0.5 text-[11px] tabular-nums text-muted-foreground" data-testid={`grid-time-${w.value}-${periodNo}`}>
                            {ownTime(w.value, periodNo)}
                          </p>
                        )}
                        {cellSlots.length > 0 ? (
                          <div className="space-y-1">
                            {cellSlots.map((slot) => {
                              const warning = roomWarningFor(slot.room_id, w.value, periodNo);
                              return (
                                <div key={slot.id} className="space-y-0.5" data-testid={`grid-slot-${slot.id}`}>
                                  <p className="font-medium" title={slot.subject?.code}>
                                    {slot.subject?.name_en ?? '—'}
                                    {slot.elective_bucket !== null && <span className="ms-1 text-xs text-info">(group {slot.elective_bucket})</span>}
                                    {slot.elective_bucket === null && slot.parallel_group_id && <span className="ms-1 text-xs text-info">(alternate)</span>}
                                  </p>
                                  {teacherName(slot.staff_id) && <p className="text-xs text-muted-foreground">{teacherName(slot.staff_id)}</p>}
                                  {slot.room && <p className="text-xs text-muted-foreground">Room {slot.room.code}</p>}
                                  {warning && (
                                    <p className="text-xs font-medium text-warning" data-testid={`room-capacity-warning-${w.value}-${periodNo}`}>
                                      ⚠ room too small ({warning.total_students}/{warning.room_capacity})
                                    </p>
                                  )}
                                </div>
                              );
                            })}
                            {isDraft && !moving && (
                              <span onClick={(e) => e.stopPropagation()} className="flex gap-2 print:hidden">
                                <ClearSlotButton versionId={selectedVersionId} sectionId={selectedSectionId} weekday={w.value} periodNo={periodNo} />
                                {!cellSlots[0]!.parallel_group_id && (
                                  <button
                                    type="button"
                                    onClick={() => setMoving({ weekday: w.value, periodNo, name: cellSlots[0]!.subject?.name_en ?? 'this lesson' })}
                                    data-testid={`move-slot-${w.value}-${periodNo}`}
                                    className="text-xs text-muted-foreground underline hover:text-foreground"
                                  >
                                    Move
                                  </button>
                                )}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">Free{isDraft && <span className="print:hidden"> · click to add</span>}</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="space-y-4 print:hidden">
      {selectedSectionId && isDraft && (
        <WriteSlotForm
          key={selectedVersionId + ':' + selectedSectionId}
          versionId={selectedVersionId}
          sectionId={selectedSectionId}
          subjects={subjects}
          rooms={rooms}
          staff={staff}
          slots={slots}
          periodNos={periodTimes.map((p) => p.periodNo)}
          cell={cell}
          weekdays={weekdays}
          busy={busy.filter((b) => b.section_id !== selectedSectionId)}
        />
      )}
      {isDraft && <PublishVersionForm versionId={selectedVersionId} />}
      {selectedSectionId && !isDraft && (
        <p data-testid="version-immutable-banner" className="text-sm text-muted-foreground">
          A published timetable can&apos;t be edited directly. Click &ldquo;Make changes&rdquo; to get a draft copy.
        </p>
      )}
      </div>
    </div>
  );
}
