import { NextRequest, NextResponse } from 'next/server';
import { supabaseServiceRole } from '@/lib/supabase/server';
import { verifyWorkerSecret } from '@/lib/exports/worker-secret';
import { verifyCronSecret } from '@/lib/comm/cron-auth';
import { must, runJob } from '@/lib/observability/job';
import { watchAuditChain } from '@/lib/observability/audit-watch';

export const maxDuration = 60;

// Links the audit rows that are waiting into each school's chain, then raises the audit alerts.
//
// The database does the linking itself every minute (job audit_chain_seal) where its scheduler
// (pg_cron) is switched on. This route is the fallback for where it is not: the hosting plan's
// daily cron calls it (vercel.json), so audit rows are never left unlinked for more than a day.
// Where the database job runs, this finds nothing to do. See docs/audit-log.md.
export async function POST(req: NextRequest) {
  if (!verifyWorkerSecret(req.headers.get('x-worker-secret'))) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  return run();
}

// Vercel Cron (see vercel.json) sends a GET with the cron secret.
export async function GET(req: NextRequest) {
  if (!verifyCronSecret(req.headers.get('authorization'))) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  return run();
}

// A call through the database API may run for 8 seconds, so the rows are linked a small batch at
// a time, for as long as there is something waiting and time left.
const TIME_BUDGET_MS = 40_000;

function run() {
  return runJob('audit/seal', async () => {
    const db = supabaseServiceRole();
    const stopAt = Date.now() + TIME_BUDGET_MS;
    let linked = 0;
    let more = true;
    while (more && Date.now() < stopAt) {
      const batch = must('link the waiting audit rows', await db.rpc('seal_audit_chain_now')) ?? 0;
      linked += batch;
      more = batch > 0;
    }
    const audit = await watchAuditChain(must('read the audit chain health', await db.rpc('audit_chain_health')) ?? []);
    return { linked, unfinished: more, ...audit };
  });
}
