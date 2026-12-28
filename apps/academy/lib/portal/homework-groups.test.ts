import { describe, expect, it } from 'vitest';
import { homeworkGroups } from './homework-groups';

describe('homework actions for the current enrolment', () => {
  it('keeps checked and submitted work out of pending and overdue, even after the due date', () => {
    const tasks = ['waiting', 'checked', 'submitted', 'draft', 'late'].map((id) => ({
      id,
      is_overdue: id !== 'waiting' && id !== 'draft',
    }));
    const groups = homeworkGroups(
      tasks,
      ['checked', 'draft', 'submitted'].map((status) => ({ homework_id: status, status })),
    );
    expect(groups.map((g) => [g.state, g.action, g.tasks.map((t) => t.id)])).toEqual([
      ['overdue', 'hw.submitWork', ['late']],
      ['pending', 'hw.submitWork', ['waiting', 'draft']],
      ['submitted', 'hw.viewSubmission', ['submitted']],
      ['reviewed', 'hw.viewFeedback', ['checked']],
    ]);
  });

  it('does not reuse a sibling’s review when no submission exists for this child', () => {
    const tasks = [{ id: 'shared', is_overdue: false }];
    homeworkGroups(tasks, [{ homework_id: 'shared', status: 'checked' }]);
    expect(homeworkGroups(tasks, []).find((g) => g.state === 'pending')?.tasks).toEqual(tasks);
  });
});
