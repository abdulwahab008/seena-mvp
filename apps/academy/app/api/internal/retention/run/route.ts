import { NextRequest, NextResponse } from 'next/server';
import { supabaseServiceRole } from '@/lib/supabase/server';
import { verifyWorkerSecret } from '@/lib/exports/worker-secret';
import { verifyCronSecret } from '@/lib/comm/cron-auth';
import { must, runJob } from '@/lib/observability/job';

export const maxDuration = 300;

// FR-T16: nightly at 03:30 Asia/Karachi from the scheduler (pg_cron runs the same function where
// available). Carries out, in resumable batches, the purge lists that an owner has approved, for
// schools that turned purging on and are active; on the 1st of the month it prepares the next
// list for approval (audit HR-03: it removes nothing a school has not asked for and approved).
// Then deletes the photo blobs named on the purge items through the storage API (bucket lifecycle
// rules cannot be set from SQL).
export async function POST(req: NextRequest) {
  if (!verifyWorkerSecret(req.headers.get('x-worker-secret'))) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  return run();
}

// Vercel Cron (see vercel.json) sends a GET with the cron secret.
export async function GET(req: NextRequest) {
  if (!verifyCronSecret(req.headers.get('authorization'))) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  return run();
}

function run() {
  return runJob('retention/run', async () => {
    const db = supabaseServiceRole();
    // These two used to be read without looking at the error, so a purge that never ran still
    // answered 200 with "tenants: 0".
    const tenants = must('run the nightly purge', await db.rpc('retention_purge_nightly'));
    const blobs = must('list the photos to delete', await db.rpc('retention_blobs_to_delete', { p_limit: 500 }));
    let deleted = 0;
    let failed = 0;
    for (const b of blobs ?? []) {
      if (!b.storage_bucket) continue;
      const { error } = await db.storage.from(b.storage_bucket).remove([b.storage_path]);
      // a bucket that does not exist, or an object already gone, counts as deleted: there is nothing left to keep
      if (error && !/not found|does not exist/i.test(error.message)) {
        failed++;
        continue;
      }
      const marked = await db.rpc('mark_retention_blob_deleted', { p_item_id: b.item_id });
      if (marked.error) {
        failed++;
        continue;
      }
      deleted++;
    }
    return { tenants: tenants ?? 0, blobsDeleted: deleted, failed };
  });
}
