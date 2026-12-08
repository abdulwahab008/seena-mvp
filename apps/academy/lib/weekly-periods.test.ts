import { describe, expect, it } from 'vitest';
import { electivePeriodsByClass, weeklyTeachingPeriods } from './weekly-periods';

const day = (n: number) => Array.from({ length: n }, () => ({ kind: 'TEACHING' })).concat({ kind: 'BREAK' });

describe('weeklyTeachingPeriods', () => {
  it('counts the default timing on each school day, with the Friday rule taking over Friday', () => {
    const templates = [
      { id: 'normal', shift: 'MORNING', is_default: true, bell_period: day(8) },
      { id: 'friday', shift: 'MORNING', is_default: false, bell_period: day(5) },
    ];
    const rules = [{ shift: 'MORNING', weekday: 5, precedence: 50, bell_template_id: 'friday' }];
    expect(weeklyTeachingPeriods('MORNING', [1, 2, 3, 4, 5, 6], templates, rules)).toBe(8 * 5 + 5);
    expect(weeklyTeachingPeriods('MORNING', [1, 2, 3, 4, 5], templates, rules)).toBe(8 * 4 + 5);
    expect(weeklyTeachingPeriods('AFTERNOON', [1, 2, 3, 4, 5, 6], templates, rules)).toBeNull();
  });
});

describe('electivePeriodsByClass', () => {
  it('counts each elective group once, by its subject with the most periods', () => {
    expect(
      electivePeriodsByClass([
        { class_level_id: 'c9', elective_bucket: 1, weekly_periods: 3 },
        { class_level_id: 'c9', elective_bucket: 1, weekly_periods: 2 },
        { class_level_id: 'c9', elective_bucket: 2, weekly_periods: 4 },
        { class_level_id: 'c9', elective_bucket: null, weekly_periods: 6 },
        { class_level_id: 'c10', elective_bucket: 1, weekly_periods: 5 },
      ]),
    ).toEqual({ c9: 7, c10: 5 });
  });
});
