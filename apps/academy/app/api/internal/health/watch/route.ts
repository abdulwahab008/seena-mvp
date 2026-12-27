import { scheduleProblems } from '@/lib/schedule-health';
import { NextRequest, NextResponse } from 'next/server';
import { supabaseServiceRole } from '@/lib/supabase/server';
import { verifyWorkerSecret } from '@/lib/exports/worker-secret';
import { verifyCronSecret } from '@/lib/comm/cron-auth';
import { sendAlert } from '@/lib/observability/alert';
import { watchAuditChain } from '@/lib/observability/audit-watch';
import { must, runJob } from '@/lib/observability/job';
import { logEvent } from '@/lib/observability/log';

// Called every 15 minutes by the database scheduler (job worker_health_watch). Two checks:
//
// 1. The job list: one alert naming the jobs that are not registered, are paused, or failed their
//    last run. A job that fails inside the database never passes through the app, so without this
//    nobody would be told.
// 2. The audit log: one alert when the nightly check found a changed or missing audit row in a
//    school's chain, or when audit rows have been waiting to be linked for more than half an hour
//    (the linker is not running).
//
// Same authentication as the other worker routes.
export async function POST(req: NextRequest) {
  if (!verifyWorkerSecret(req.headers.get('x-worker-secret'))) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  return run();
}

export async function GET(req: NextRequest) {
  if (!verifyCronSecret(req.headers.get('authorization'))) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  return run();
}

function run() {
  return runJob('health/watch', async () => {
    const db = supabaseServiceRole();
    const audit = await watchAuditChain(must('read the audit chain health', await db.rpc('audit_chain_health')) ?? []);

    const jobs = must('read the job list', await db.rpc('schedule_health')) ?? [];
    const problems = scheduleProblems(jobs);
    if (problems.length === 0) return { jobs: jobs.length, problems: 0, alerted: false, audit };

    const names = problems.map((problem) => problem.job).sort();
    const summary = names.slice(0, 8).join(', ') + (names.length > 8 ? ` and ${names.length - 8} more` : '');
    logEvent('warn', 'jobs_unhealthy', { count: problems.length, jobs: summary });
    // The key is the set of failing jobs: the same set is announced once per ten minutes at most,
    // a different set straight away.
    const alerted = await sendAlert(`jobs:${names.join(',')}`, `${problems.length} background job${problems.length === 1 ? ' is' : 's are'} not healthy`, {
      jobs: summary,
      first: `${problems[0]!.job}: ${problems[0]!.problem}`,
    });
    return { jobs: jobs.length, problems: problems.length, alerted, audit };
  });
}
