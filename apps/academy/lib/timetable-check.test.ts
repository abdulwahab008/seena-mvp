import { describe, expect, it } from 'vitest';
import { describeIssue, type CheckIssue } from './timetable-check';

const names = { teacher: () => 'Ms Sana', section: () => 'Class 9 A', room: () => 'R1' };
const issue = (p: Partial<CheckIssue>): CheckIssue => ({ severity: 'WARNING', code: '', detail: '', staff_id: null, section_id: null, room_id: null, weekday: null, period_no: null, ...p });

describe('describeIssue', () => {
  it('names the teacher and the period of a clash', () => {
    expect(describeIssue(issue({ severity: 'ERROR', code: 'TEACHER_CLASH', detail: '2 sections at period 3, Monday', weekday: 1, period_no: 3 }), names)).toEqual({
      group: 'clash',
      text: 'Ms Sana has two classes at once: Monday period 3',
    });
  });
  it('reads a workload limit', () => {
    expect(describeIssue(issue({ code: 'TEACHER_OVERLOADED', detail: '8 > 7, Tuesday' }), names).text).toBe('Ms Sana has 8 periods on Tuesday (most allowed 7)');
    expect(describeIssue(issue({ code: 'TEACHER_CONSECUTIVE', detail: '5 > 4' }), names).text).toBe('Ms Sana teaches 5 periods in a row (most allowed 4)');
  });
  it('names the day a part-time teacher is off', () => {
    expect(describeIssue(issue({ code: 'TEACHER_DAY_OFF', detail: 'Thursday period 4', weekday: 4, period_no: 4 }), names).text).toBe(
      "Ms Sana doesn't come in on Thursday, but has Class 9 A on Thursday period 4",
    );
  });
  it('puts a lesson outside the day under timing', () => {
    expect(describeIssue(issue({ severity: 'ERROR', code: 'OUTSIDE_TIMING', detail: 'Friday has no period 8', weekday: 5, period_no: 8 }), names)).toEqual({
      group: 'timing',
      text: 'Class 9 A: lesson on Friday period 8, but Friday has no period 8',
    });
  });
});
