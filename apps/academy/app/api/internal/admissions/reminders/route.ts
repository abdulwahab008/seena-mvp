import { NextRequest, NextResponse } from 'next/server';
import { supabaseServiceRole } from '@/lib/supabase/server';
import { verifyWorkerSecret } from '@/lib/exports/worker-secret';
import { verifyCronSecret } from '@/lib/comm/cron-auth';
import { must, runJob } from '@/lib/observability/job';

// Queues admissions follow-up and appointment reminders and SMS fallbacks for every tenant, so the
// Reminders page no longer has to be clicked. Scheduled just before the message worker in vercel.json;
// the queued rows reach public.message through the outbound_message trigger and are sent by it.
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
  return runJob('admissions/reminders', async () => {
    const db = supabaseServiceRole();
    const [followups, appointments, fallbacks] = await Promise.all([
      db.rpc('fn_queue_followup_reminders'),
      db.rpc('fn_queue_appointment_reminders'),
      db.rpc('fn_process_sms_fallbacks'),
    ]);
    return {
      followups: must('queue the follow-up reminders', followups),
      appointments: must('queue the appointment reminders', appointments),
      fallbacks: must('process the SMS fallbacks', fallbacks),
    };
  });
}
