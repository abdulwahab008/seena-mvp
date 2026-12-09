import { describe, expect, it } from 'vitest';
import { fitToWeek, weekPeriods } from './weekly-periods';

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
