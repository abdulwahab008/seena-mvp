import { describe, expect, it } from 'vitest';
import { weekPeriods, weeklyTeachingPeriods } from './weekly-periods';

const day = (n: number) =>
  Array.from({ length: n }, (_, i): { kind: string; period_no: number | null } => ({ kind: 'TEACHING', period_no: i + 1 })).concat({ kind: 'BREAK', period_no: null });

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
    // A class going home after period 6 gets 6 a day, and Friday's 5.
    expect(weeklyTeachingPeriods('MORNING', [1, 2, 3, 4, 5, 6], templates, rules, 6)).toBe(6 * 5 + 5);
  });
});

describe('weekPeriods', () => {
  it('counts each elective group once, by its subject with the most periods', () => {
    expect(
      weekPeriods([
        { weeklyPeriods: 6, electiveBucket: null },
        { weeklyPeriods: 3, electiveBucket: 1 },
        { weeklyPeriods: 2, electiveBucket: 1 },
        { weeklyPeriods: 4, electiveBucket: 2 },
      ]),
    ).toBe(13);
    expect(weekPeriods([])).toBe(0);
  });
});
