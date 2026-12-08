import { describe, expect, it } from 'vitest';
import { spreadPeriods, weeklyTeachingPeriods } from './weekly-periods';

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

describe('spreadPeriods', () => {
  it('keeps the proportions and adds up to the total exactly', () => {
    const parts = spreadPeriods([6, 6, 6, 5, 3, 3, 2, 3], 48);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(48);
    expect(parts[0]).toBeGreaterThan(parts[6]!);
    expect(spreadPeriods([6, 3], 0)).toEqual([0, 0]);
  });
});
