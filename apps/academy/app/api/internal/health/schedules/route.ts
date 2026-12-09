import { NextRequest, NextResponse } from 'next/server';
import { supabaseServiceRole } from '@/lib/supabase/server';
import { verifyWorkerSecret } from '@/lib/exports/worker-secret';
import { verifyCronSecret } from '@/lib/comm/cron-auth';

// Is the background work running? One row per job on app.scheduled_job with what is wrong with
// it, if anything. Answers 200 when every switched-on job is registered and its last run did not
// fail, 503 otherwise, so an uptime monitor can watch it. Same authentication as the workers.
export async function GET(req: NextRequest) {
  const ok = verifyWorkerSecret(req.headers.get('x-worker-secret')) || verifyCronSecret(req.headers.get('authorization'));
  if (!ok) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const { data, error } = await supabaseServiceRole().rpc('schedule_health');
  if (error) return NextResponse.json({ healthy: false, error: error.message }, { status: 503 });

  const jobs = data ?? [];
  const problems = jobs.filter((j) => j.problem);
  return NextResponse.json(
    { healthy: problems.length === 0, jobs: jobs.length, problems: problems.map((j) => ({ job: j.jobname, problem: j.problem, lastRunAt: j.last_run_at })), detail: jobs },
    { status: problems.length === 0 ? 200 : 503 },
  );
}
