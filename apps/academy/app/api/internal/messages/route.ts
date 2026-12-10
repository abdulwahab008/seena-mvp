import { NextRequest, NextResponse } from 'next/server';
import { verifyWorkerSecret } from '@/lib/exports/worker-secret';
import { verifyCronSecret } from '@/lib/comm/cron-auth';
import { runMessageWorker } from '@/lib/comm/worker';
import { runJob } from '@/lib/observability/job';

export const maxDuration = 120;

// The message worker (lib/comm/worker.ts). Called every minute by the database scheduler
// (app.scheduled_job "worker_messages", with the worker secret), and once a day by the hosting
// cron as a fallback. Each call keeps sending until the queue is empty or about 90 seconds have
// passed, well inside maxDuration.
export async function POST(req: NextRequest) {
  if (!verifyWorkerSecret(req.headers.get('x-worker-secret'))) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  return runJob('messages', () => runMessageWorker());
}

// Vercel Cron (see vercel.json) sends a GET with the cron secret.
export async function GET(req: NextRequest) {
  if (!verifyCronSecret(req.headers.get('authorization'))) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  return runJob('messages', () => runMessageWorker());
}
