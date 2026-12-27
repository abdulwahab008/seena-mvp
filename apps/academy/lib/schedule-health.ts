type Job = {
  jobname: string;
  enabled: boolean;
  problem: string | null;
  last_run_at: string | null;
  last_status: string | null;
};

// Three missed intervals gives a running worker time to finish. Monthly and
// nightly jobs can legitimately have no runs yet on a newly provisioned school.
const workerMinutes = new Map([
  ['worker_messages', 1],
  ['worker_exports', 2],
  ['worker_exam_papers', 2],
  ['worker_health_watch', 15],
]);

export function scheduleProblems(jobs: Job[], now = Date.now()) {
  const problems = jobs
    .filter((job) => job.enabled && job.problem)
    .map((job) => ({ job: job.jobname, problem: job.problem, lastRunAt: job.last_run_at }));
  for (const [name, interval] of workerMinutes) {
    const job = jobs.find((j) => j.jobname === name);
    if (job?.problem && job.enabled) continue;
    const last = Date.parse(job?.last_run_at ?? '');
    if (!job?.enabled || !Number.isFinite(last) || now - last > 3 * interval * 60_000 || job.last_status === 'failed') {
      problems.push({
        job: name,
        problem: !job?.enabled ? 'Required worker is missing or disabled' : 'No healthy run in the last three scheduled intervals',
        lastRunAt: job?.last_run_at ?? null,
      });
    }
  }
  return problems;
}
