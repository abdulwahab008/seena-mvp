import { describe, expect, it } from 'vitest';
import { dayName, lessonDays, schoolDays, weekDays } from './school-days';

describe('school days', () => {
  it('uses the campus days Monday first, and Monday–Saturday when none are set', () => {
    expect(schoolDays([5, 1, 3, 1])).toEqual([1, 3, 5]);
    expect(schoolDays(null)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(weekDays([{ working_days: [1, 2, 3, 4, 5] }, { working_days: [1, 2] }], [{ weekday: 6 }])).toEqual([1, 2, 3, 4, 5, 6]);
    expect(weekDays([], [])).toEqual([1, 2, 3, 4, 5, 6]);
    expect(dayName(7)).toBe('Sunday');
  });

  it('gives timetable lesson days with Sunday as 0, in week order', () => {
    expect(lessonDays([7, 1, 2, 3, 4])).toEqual([0, 1, 2, 3, 4]);
    expect(lessonDays([1, 2, 3, 4, 5, 6, 7])).toEqual([1, 2, 3, 4, 5, 6, 0]);
    expect(lessonDays([1, 2, 3, 4, 5], [6])).toEqual([1, 2, 3, 4, 5, 6]);
    expect(weekDays([{ working_days: [7, 1] }], [{ weekday: 0 }])).toEqual([0, 1]);
    expect(dayName(0)).toBe('Sunday');
  });
});
