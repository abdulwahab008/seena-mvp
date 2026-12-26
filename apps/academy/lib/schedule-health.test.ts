import { expect, it } from 'vitest';
import { scheduleProblems } from './schedule-health';

const now = Date.parse('2026-12-26T08:00:00Z');
const healthy = ['worker_messages', 'worker_exports', 'worker_exam_papers', 'worker_health_watch'].map((jobname) => ({
  jobname,
  enabled: true,
  problem: null,
  last_run_at: new Date(now - 90_000).toISOString(),
  last_status: 'succeeded',
}));

it('tolerates scheduled work in progress and optional jobs without a first run', () => {
  expect(scheduleProblems([...healthy, { ...healthy[0]!, jobname: 'monthly', last_run_at: null }], now)).toEqual([]);
  expect(
    scheduleProblems(
      healthy.map((j) => ({ ...j, last_status: 'running' })),
      now,
    ),
  ).toEqual([]);
});

it('reports missing, disabled and stale workers and preserves the scheduler diagnosis', () => {
  expect(scheduleProblems([], now)).toHaveLength(4);
  const jobs = [
    { ...healthy[0]!, last_run_at: new Date(now - 181_000).toISOString() },
    { ...healthy[1]!, enabled: false },
    { ...healthy[2]!, last_run_at: null },
    { ...healthy[3]!, problem: 'not registered' },
  ];
  const problems = scheduleProblems(jobs, now);
  expect(problems).toHaveLength(4);
  expect(problems[0]?.problem).toBe('not registered');
});
