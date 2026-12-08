import { describe, expect, it } from 'vitest';
import { dayName, schoolDays, weekDays } from './school-days';

describe('school days', () => {
  it('uses the campus days Monday first, and Monday–Saturday when none are set', () => {
    expect(schoolDays([5, 1, 3, 1])).toEqual([1, 3, 5]);
    expect(schoolDays(null)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(weekDays([{ working_days: [1, 2, 3, 4, 5] }, { working_days: [1, 2] }], [{ weekday: 6 }])).toEqual([1, 2, 3, 4, 5, 6]);
    expect(weekDays([], [])).toEqual([1, 2, 3, 4, 5, 6]);
    expect(dayName(7)).toBe('Sunday');
  });
});
