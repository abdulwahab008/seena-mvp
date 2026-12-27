import { NextRequest, NextResponse } from 'next/server';
import { supabaseServiceRole } from '@/lib/supabase/server';
import { processDigestDeliveries } from '@/lib/digests/process';
import { SchoolSmsTransport, transportFor } from '@/lib/digests/transport';
import { WhatsAppCloudTransport } from '@/lib/digests/whatsapp';
import { ResendEmailTransport } from '@/lib/comm/email-transport';
import { HttpSmsTransport, type HttpSmsConfig } from '@/lib/comm/http-sms';
import { emailConfigured } from '@/lib/email/send';
import { verifyWorkerSecret } from '@/lib/exports/worker-secret';
import { verifyCronSecret } from '@/lib/comm/cron-auth';
import { must, runJob } from '@/lib/observability/job';

export const maxDuration = 120;

// FR-S05/S06: the digest worker. Called every minute or so by the scheduler.
// Authenticated by the worker secret only. Each channel goes to its real provider: email
// through the mail service, SMS through the school's own gateway, WhatsApp with the token
// read from the database vault (service role), never from a client-visible variable. A
// channel with no provider set up fails with that reason; it used to be marked "sent" by a
// development stub (audit fix API-01).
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
    // If the vault cannot be read the job must stop rather than report every WhatsApp digest as
    // "no provider".
    const token = must('read the WhatsApp token', tokenRead);
    const phoneId = must('read the WhatsApp phone number id', phoneIdRead);
    const sms = new SchoolSmsTransport(async (tenantId) => {
      const gateway = must('read the school SMS gateway', await db.rpc('sms_gateway_for_dispatch', { p_tenant_id: tenantId }).maybeSingle());
      return gateway ? new HttpSmsTransport(gateway.config as HttpSmsConfig, gateway.api_key, gateway.sender_id ?? '') : null;
    });
    return processDigestDeliveries(
      db,
      transportFor(process.env, {
        ...(token && phoneId ? { whatsapp: new WhatsAppCloudTransport({ accessToken: token, phoneNumberId: phoneId }) } : {}),
        ...(emailConfigured() ? { email: new ResendEmailTransport() } : {}),
        sms,
      }),
    );
  });
}
