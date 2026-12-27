import { describe, expect, it } from 'vitest';
import { shiftCoverage, teachingCoverage } from './teaching-setup';

const sections = [
  { id: '1A', class_level_id: '1' },
  { id: '1B', class_level_id: '1' },
  { id: '2A', class_level_id: '2' },
];
const maths = { class_level_id: '1', subject_id: 'maths' };
const art = { class_level_id: '2', subject_id: 'art' };
const assignments = [
  { section_id: '1A', subject_id: 'maths' },
  { section_id: '1B', subject_id: 'maths' },
  { section_id: '2A', subject_id: 'art' },
];

describe('shared school setup and timetable progress', () => {
  it('does not mark an empty school complete', () => {
    expect(teachingCoverage([], [], [])).toMatchObject({ subjectsDone: false, teachersDone: false });
  });

  it('checks the default timing of each shift used by an active section', () => {
    const am = { shift: 'morning' };
    const pm = { shift: 'afternoon' };
    expect(shiftCoverage([], [am]).timingsDone).toBe(false);
    expect(shiftCoverage([am, am, pm], [am, am])).toEqual({ timingsDone: false, timingsDetail: '1 of 2 shifts' });
    expect(shiftCoverage([am, pm], [pm, am]).timingsDone).toBe(true);
  });

  it('requires a plan for every active class even when all planned subjects have teachers', () => {
    expect(teachingCoverage(sections, [maths], assignments)).toEqual({
      subjectsDone: false,
      subjectDetail: '1 of 2 classes',
      teachersDone: false,
      teacherDetail: '2 of 2 class subjects have a teacher',
    });
  });

  it('counts each section and subject pair once and ignores unrelated assignments', () => {
    const wrong = { section_id: '2A', subject_id: 'maths' };
    expect(teachingCoverage(sections, [maths, maths, art], [...assignments.slice(0, 2), wrong, assignments[0]!])).toEqual({
      subjectsDone: true,
      subjectDetail: '2 of 2 classes',
      teachersDone: false,
      teacherDetail: '2 of 3 class subjects have a teacher',
    });
    expect(teachingCoverage(sections, [maths, art], assignments).teachersDone).toBe(true);
  });
});
