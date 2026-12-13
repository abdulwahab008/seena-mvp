'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import { saveStaffAttendance } from './actions';
import { STAFF_STATUSES } from './statuses';

type Status = (typeof STAFF_STATUSES)[number];
const LABEL: Record<Status, string> = { present: 'Present', absent: 'Absent', late: 'Late', half_day: 'Half day', on_leave: 'Leave' };
// Full class names, so Tailwind keeps them: the chosen status fills with its colour.
const CHOSEN: Record<Status, string> = {
  present: 'peer-checked:border-success peer-checked:bg-success peer-checked:text-success-foreground',
  absent: 'peer-checked:border-destructive peer-checked:bg-destructive peer-checked:text-destructive-foreground',
  late: 'peer-checked:border-warning peer-checked:bg-warning peer-checked:text-warning-foreground',
  half_day: 'peer-checked:border-info peer-checked:bg-info peer-checked:text-info-foreground',
  on_leave: 'peer-checked:border-border peer-checked:bg-muted-foreground peer-checked:text-background',
};
const DOT: Record<Status, string> = { present: 'bg-success', absent: 'bg-destructive', late: 'bg-warning', half_day: 'bg-info', on_leave: 'bg-muted-foreground' };

const schema = z.object({ marks: z.record(z.string(), z.enum(STAFF_STATUSES)) });
type Values = z.infer<typeof schema>;

export type StaffMark = { id: string; name: string; code: string; role: string | null; status: Status | null; source: string | null };

/** Picking a day shows it straight away. */
export function StaffAttendanceDate({ date, max }: { date: string; max: string }) {
  const router = useRouter();
  return <DatePicker aria-label="Date" value={date} max={max} className="w-44" onChange={(d) => d && router.push(`/attendance/staff?date=${d}`)} />;
}

export function StaffRegister({ campusId, date, staff, savedCount }: { campusId: string; date: string; staff: StaffMark[]; savedCount: number }) {
  const [pending, startTransition] = useTransition();
  const { register, handleSubmit, setValue, watch } = useForm<Values>({
    resolver: zodResolver(schema),
    // Keys are prefixed: a UUID that starts with a digit would make react-hook-form build an array.
    defaultValues: { marks: Object.fromEntries(staff.map((s) => [`s${s.id}`, s.status ?? 'present'])) },
  });
  const marks = watch('marks');
  const count = (st: Status) => Object.values(marks ?? {}).filter((m) => m === st).length;

  const onSubmit = handleSubmit((v) =>
    startTransition(async () => {
      const rows = Object.entries(v.marks).map(([key, status]) => ({ staff_id: key.slice(1), status }));
      const res = await saveStaffAttendance({ campusId, date, rows });
      if (res.error) return void toast.error(res.error);
      toast.success(res.locked ? `Saved ${res.written}. ${res.locked} on approved leave were left as leave.` : `Saved attendance for ${res.written} staff.`);
    }),
  );

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <section aria-label="Summary" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        {STAFF_STATUSES.map((st) => (
          <span key={st} className="inline-flex items-center gap-1.5">
            <span className={`h-2 w-2 rounded-full ${DOT[st]}`} aria-hidden />
            <span className="text-muted-foreground">{LABEL[st]}</span>
            <span className="font-semibold tabular-nums">{count(st)}</span>
          </span>
        ))}
        <span className="text-xs text-muted-foreground">
          {savedCount === 0 ? '· Not saved yet for this day' : savedCount < staff.length ? `· ${savedCount} of ${staff.length} saved` : '· Saved'}
        </span>
      </section>

      <div className="divide-y rounded-lg border bg-card">
        {staff.map((s) => (
          <div key={s.id} data-testid="staff-attendance-row" className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{s.name}</p>
              <p className="truncate text-xs text-muted-foreground">
                {[s.role, s.code].filter(Boolean).join(' · ')}
                {s.source && s.source !== 'manual' && ` · from ${s.source}`}
              </p>
            </div>
            <div className="grid grid-cols-5 gap-1 sm:flex" role="radiogroup" aria-label={`Status for ${s.name}`}>
              {STAFF_STATUSES.map((st) => (
                <label key={st} className="relative">
                  <input type="radio" value={st} className="peer absolute inset-0 cursor-pointer opacity-0" {...register(`marks.s${s.id}`)} />
                  <span
                    className={`flex h-8 items-center justify-center whitespace-nowrap rounded-md border px-1 text-[11px] font-medium text-muted-foreground peer-[:not(:checked):hover]:bg-muted peer-focus-visible:ring-2 peer-focus-visible:ring-ring sm:px-2.5 sm:text-xs ${CHOSEN[st]}`}
                  >
                    {LABEL[st]}
                  </span>
                </label>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card/95 px-4 py-3 shadow-md backdrop-blur">
        <span className="text-sm text-muted-foreground">{staff.length} staff</span>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => staff.forEach((s) => setValue(`marks.s${s.id}`, 'present'))}>
            Mark all present
          </Button>
          <Button type="submit" size="sm" disabled={pending}>
            {pending ? 'Saving…' : 'Save attendance'}
          </Button>
        </div>
      </div>
    </form>
  );
}
