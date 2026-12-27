import { WEEKDAY_LABELS } from '@/lib/validation/common';

// School days follow campus.working_days: 1 = Monday … 7 = Sunday. Timetable lessons
// (timetable_slot.weekday) count Sunday as 0 instead, like Date.getDay(); lessonDays() converts.
export const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7] as const;
const DEFAULT_DAYS = [1, 2, 3, 4, 5, 6];

export const dayName = (day: number) => WEEKDAY_LABELS[day % 7] ?? `Day ${day}`;

// The days a campus teaches, Monday first.
export function schoolDays(workingDays: number[] | null | undefined): number[] {
  const days = workingDays?.length ? workingDays : DEFAULT_DAYS;
  return [...new Set(days)].sort((a, b) => a - b);
}

// Timetable weekdays in week order: Monday first, but Sunday first for a Sunday-to-Thursday week (Sunday on, Saturday off).
export function sortDays(days: number[]): number[] {
  const unique = [...new Set(days)];
  const sundayFirst = unique.includes(0) && !unique.includes(6);
  return unique.sort((a, b) => (sundayFirst ? a - b : (a || 7) - (b || 7)));
}

// School days as timetable weekdays (Sunday 0), plus any extra lesson days, in week order.
export function lessonDays(workingDays: number[] | null | undefined, extra: number[] = []): number[] {
  return sortDays([...schoolDays(workingDays).map((d) => d % 7), ...extra]);
}

// For timetable views that may span campuses: every campus's school days, plus any day with lessons.
export function weekDays(campuses: { working_days: number[] | null }[], slots: { weekday: number }[]): number[] {
  const days = campuses.length ? campuses.flatMap((c) => schoolDays(c.working_days)) : DEFAULT_DAYS;
  return lessonDays(days, slots.map((s) => s.weekday));
}
