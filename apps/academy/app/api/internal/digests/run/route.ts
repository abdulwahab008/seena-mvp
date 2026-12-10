import { NextRequest, NextResponse } from 'next/server';
import { supabaseServiceRole } from '@/lib/supabase/server';
import { processDigestDeliveries } from '@/lib/digests/process';
import { transportFor } from '@/lib/digests/transport';
import { WhatsAppCloudTransport } from '@/lib/digests/whatsapp';
import { verifyWorkerSecret } from '@/lib/exports/worker-secret';
import { verifyCronSecret } from '@/lib/comm/cron-auth';
import { must, runJob } from '@/lib/observability/job';

export const maxDuration = 120;

// FR-S05/S06: the digest worker. Called every minute or so by the scheduler.
// Authenticated by the worker secret only. The WhatsApp token is read from the
// database vault (service role), never from a client-visible variable; without
// it WhatsApp digests use the dev transport instead of pretending to send.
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
  return runJob('digests/run', async () => {
    const db = supabaseServiceRole();
    const [tokenRead, phoneIdRead] = await Promise.all([
      db.rpc('digest_provider_secret', { p_name: 'whatsapp_waba_token' }),
      db.rpc('digest_provider_secret', { p_name: 'whatsapp_phone_number_id' }),
    ]);
    // If the vault cannot be read the job must stop: carrying on would quietly hand real digests
    // to the dev transport, which sends nothing.
    const token = must('read the WhatsApp token', tokenRead);
    const phoneId = must('read the WhatsApp phone number id', phoneIdRead);
    const whatsapp = token && phoneId ? new WhatsAppCloudTransport({ accessToken: token, phoneNumberId: phoneId }) : undefined;
    return processDigestDeliveries(db, transportFor(process.env, whatsapp));
  });
}
