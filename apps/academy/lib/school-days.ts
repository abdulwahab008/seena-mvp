import { WEEKDAY_LABELS } from '@/lib/validation';

// Weekdays here follow campus.working_days and timetable_slot.weekday: 1 = Monday … 7 = Sunday.
export const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7] as const;
const DEFAULT_DAYS = [1, 2, 3, 4, 5, 6];

export const dayName = (day: number) => WEEKDAY_LABELS[day % 7] ?? `Day ${day}`;

// The days a campus teaches, Monday first.
export function schoolDays(workingDays: number[] | null | undefined): number[] {
  const days = workingDays?.length ? workingDays : DEFAULT_DAYS;
  return [...new Set(days)].sort((a, b) => a - b);
}

// For timetable views that may span campuses: every campus's school days, plus any day with lessons.
export function weekDays(campuses: { working_days: number[] | null }[], slots: { weekday: number }[]): number[] {
  const days = campuses.length ? campuses.flatMap((c) => schoolDays(c.working_days)) : DEFAULT_DAYS;
  return schoolDays([...days, ...slots.map((s) => s.weekday)]);
}
