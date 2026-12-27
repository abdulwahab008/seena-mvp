import { describe, expect, it } from 'vitest';
import { challanPdfHref, planChallanPrint, type PrintGroup } from './print-plan';

const g = (classLevelId: string, className: string, sectionId: string, sectionName: string, challans: number): PrintGroup => ({
  classLevelId,
  className,
  sectionId,
  sectionName,
  challans,
});

describe('planChallanPrint', () => {
  const small = [g('c1', 'Class 1', 's1', 'A', 30), g('c1', 'Class 1', 's2', 'B', 28), g('c2', 'Class 2', 's3', 'A', 35)];

  it('prints a small campus as one file', () => {
    expect(planChallanPrint(small)).toEqual([{ label: 'Every class', challans: 93 }]);
  });

  it('prints one class or one section when asked', () => {
    expect(planChallanPrint(small, { classLevelId: 'c1' })).toEqual([{ label: 'Class 1', challans: 58, classLevelId: 'c1' }]);
    expect(planChallanPrint(small, { classLevelId: 'c1', sectionId: 's2' })).toEqual([
      { label: 'Class 1 · B', challans: 28, classLevelId: 'c1', sectionId: 's2' },
    ]);
  });

  it('returns nothing when there are no challans in scope', () => {
    expect(planChallanPrint([])).toEqual([]);
    expect(planChallanPrint(small, { classLevelId: 'missing' })).toEqual([]);
    expect(planChallanPrint([g('c1', 'Class 1', 's1', 'A', 0)])).toEqual([]);
  });

  it('splits a campus that is too big for one file by class, and a class that is too big by section', () => {
    const big = [
      g('c1', 'Class 1', 's1', 'A', 250),
      g('c1', 'Class 1', 's2', 'B', 240),
      g('c2', 'Class 2', 's3', 'A', 120),
      g('c3', 'Class 3', 's4', 'A', 90),
    ];
    expect(planChallanPrint(big)).toEqual([
      { label: 'Class 1 · A', challans: 250, classLevelId: 'c1', sectionId: 's1' },
      { label: 'Class 1 · B', challans: 240, classLevelId: 'c1', sectionId: 's2' },
      { label: 'Class 2', challans: 120, classLevelId: 'c2' },
      { label: 'Class 3', challans: 90, classLevelId: 'c3' },
    ]);
    // every file fits, and nothing is lost or printed twice
    const files = planChallanPrint(big);
    expect(files.every((f) => f.challans <= 400)).toBe(true);
    expect(files.reduce((n, f) => n + f.challans, 0)).toBe(700);
  });

  it('flags a single section that is itself too big', () => {
    expect(planChallanPrint([g('c1', 'Class 1', 's1', 'A', 401)])).toEqual([
      { label: 'Class 1 · A', challans: 401, classLevelId: 'c1', sectionId: 's1', tooLarge: true },
    ]);
  });

  it('honours a smaller limit', () => {
    expect(planChallanPrint(small, {}, 60).map((f) => f.label)).toEqual(['Class 1', 'Class 2']);
  });
});

describe('challanPdfHref', () => {
  it('builds the link for the whole campus, a class and a section', () => {
    expect(challanPdfHref('camp', '2027-03')).toBe('/api/challans/batch/pdf?campus=camp&period=2027-03-01');
    expect(challanPdfHref('camp', '2027-03', { classLevelId: 'c1' })).toBe('/api/challans/batch/pdf?campus=camp&period=2027-03-01&class=c1');
    expect(challanPdfHref('camp', '2027-03', { classLevelId: 'c1', sectionId: 's1' })).toBe(
      '/api/challans/batch/pdf?campus=camp&period=2027-03-01&class=c1&section=s1',
    );
  });
});
