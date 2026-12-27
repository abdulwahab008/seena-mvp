import { NextRequest, NextResponse } from 'next/server';
import { supabaseServiceRole } from '@/lib/supabase/server';
import { processExportJobs } from '@/lib/exports/process-jobs';
import { verifyWorkerSecret } from '@/lib/exports/worker-secret';
import { processTenantExports } from '@/lib/tenant-export/process';
import { runJob } from '@/lib/observability/job';

export const maxDuration = 300;

// Called by the long-running worker / scheduler (and kicked once by the request
// action for responsiveness). Reachable with the worker secret only.
export async function POST(req: NextRequest) {
  if (!verifyWorkerSecret(req.headers.get('x-worker-secret'))) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  return runJob('exports/run', async () => {
    const db = supabaseServiceRole();
    const result = await processExportJobs(db);
    // FR-A19: the same worker also builds whole-school archives.
    const tenant = await processTenantExports(db);
    return { ...result, tenantArchives: tenant };
  });
}
