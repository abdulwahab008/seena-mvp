import { describe, expect, it } from 'vitest';
import { fitToWeek, weekPeriods, weeklyTeachingPeriods } from './weekly-periods';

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

const req = (...ns: number[]) => ns.map((n) => ({ weeklyPeriods: n, electiveBucket: null }));

describe('fitToWeek', () => {
  it('scales 40 periods down to 30 by share, adding up exactly', () => {
    const items = req(6, 6, 4, 6, 3, 5, 6, 4);
    const out = fitToWeek(items, 30)!;
    expect(out.reduce((a, b) => a + b, 0)).toBe(30);
    expect(out).toEqual([5, 5, 3, 4, 2, 4, 4, 3]);
  });

  it('scales up from 25 to 30', () => {
    expect(fitToWeek(req(10, 10, 5), 30)).toEqual([12, 12, 6]);
  });

  it('keeps every subject at 1 or more and leaves empty ones empty', () => {
    const out = fitToWeek(req(20, 1, 1, 0), 10)!;
    expect(out).toEqual([8, 1, 1, 0]);
  });

  it('counts an elective group once and scales its members together', () => {
    const items = [...req(10, 10), { weeklyPeriods: 10, electiveBucket: 1 }, { weeklyPeriods: 6, electiveBucket: 1 }];
    const out = fitToWeek(items, 15)!;
    expect(weekPeriods(out.map((n, i) => ({ weeklyPeriods: n, electiveBucket: items[i]!.electiveBucket })))).toBe(15);
    expect(out[3]).toBeLessThanOrEqual(out[2]!);
  });

  it('gives up when there are more subjects than periods', () => {
    expect(fitToWeek(req(1, 1, 1), 2)).toBeNull();
  });
});
