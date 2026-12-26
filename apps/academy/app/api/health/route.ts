import { NextResponse } from 'next/server';
import { scheduleProblems } from '@/lib/schedule-health';
import { env } from '@/lib/env';
import { supabaseServiceRole } from '@/lib/supabase/server';
import { logEvent, messageOf } from '@/lib/observability/log';

// Is the site up? For an uptime monitor: no sign-in, no secret, nothing private in the answer.
//
//   200 {"status":"ok"}        the app is running and the database answered
//   200 {"status":"degraded"}  the database answered, but a background job is not running or
//                              failed its last run (details: /api/internal/health/schedules,
//                              which needs the worker secret)
//   503 {"status":"down"}      the database did not answer within 3 seconds
//
// The answers are remembered for a few seconds, so hammering this address cannot be used to load
// the database.

export const dynamic = 'force-dynamic';

type Database = 'ok' | 'down';
type Jobs = 'ok' | 'failing' | 'unknown';

const DATABASE_TTL_MS = 10_000;
const JOBS_TTL_MS = 60_000;
const PING_TIMEOUT_MS = 3_000;

let lastDatabase: { at: number; value: Database } | null = null;
let lastJobs: { at: number; value: Jobs } | null = null;

async function checkDatabase(now: number): Promise<Database> {
  if (lastDatabase && now - lastDatabase.at < DATABASE_TTL_MS) return lastDatabase.value;
  let value: Database = 'down';
  let reason = '';
  try {
    const key = env().NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const response = await fetch(`${env().NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/health_ping`, {
      method: 'POST',
      headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: '{}',
      cache: 'no-store',
      signal: AbortSignal.timeout(PING_TIMEOUT_MS),
    });
    if (response.ok) value = 'ok';
    else reason = `the database API answered ${response.status}`;
  } catch (error) {
    reason = error instanceof Error && error.name === 'TimeoutError' ? `no answer within ${PING_TIMEOUT_MS / 1000} seconds` : messageOf(error);
  }
  if (value === 'down') logEvent('error', 'health_database_down', { message: reason });
  lastDatabase = { at: now, value };
  return value;
}

async function checkJobs(now: number): Promise<Jobs> {
  if (lastJobs && now - lastJobs.at < JOBS_TTL_MS) return lastJobs.value;
  let value: Jobs = 'unknown';
  try {
    const { data, error } = await supabaseServiceRole().rpc('schedule_health');
    if (!error) value = scheduleProblems(data ?? [], now).length ? 'failing' : 'ok';
  } catch {
    value = 'unknown';
  }
  lastJobs = { at: now, value };
  return value;
}

// A release probe or an HTTP-only monitor can opt into a 503 for unhealthy jobs.
export async function GET(request: Request) {
  const strict = new URL(request.url).searchParams.get('strict') === '1';
  const now = Date.now();
  const database = await checkDatabase(now);
  const backgroundJobs = database === 'ok' ? await checkJobs(now) : 'unknown';
  const status = database === 'down' ? 'down' : backgroundJobs !== 'ok' ? 'degraded' : 'ok';
  return NextResponse.json(
    { status, database, backgroundJobs, release: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null, time: new Date(now).toISOString() },
    { status: status === 'down' || (strict && status !== 'ok') ? 503 : 200, headers: { 'cache-control': 'no-store' } },
  );
}
