import { NextResponse } from 'next/server';
import { sendAlert } from './alert';
import { logEvent, messageOf } from './log';

/** Thrown inside a job when a step it depends on failed, so the job answers 500 instead of 200. */
export class JobStepFailed extends Error {
  constructor(step: string, cause: unknown) {
    super(`${step}: ${messageOf(cause)}`);
    this.name = 'JobStepFailed';
  }
}

/** Stops the job if a database call came back with an error. Returns the data otherwise. */
export function must<T>(step: string, result: { data: T; error: unknown }): T {
  if (result.error) throw new JobStepFailed(step, result.error);
  return result.data;
}

/**
 * Runs one background job and answers for it.
 *
 * A job that throws answers 500 with a logged reason and an alert, so the scheduler, the host's
 * cron log and an uptime monitor can all see it. A job that finishes but reports items it could
 * not process (a `failed` count above zero in its summary) still answers 200, because those items
 * are retried on the next run, but the count is written to the log.
 */
export async function runJob(job: string, work: () => Promise<unknown>): Promise<NextResponse> {
  const started = Date.now();
  try {
    const summary = await work();
    const failed = countFailed(summary);
    if (failed > 0) logEvent('warn', 'job_items_failed', { job, failed, ms: Date.now() - started });
    return NextResponse.json(summary ?? {});
  } catch (error) {
    const message = messageOf(error);
    logEvent('error', 'job_failed', { job, message, ms: Date.now() - started });
    await sendAlert(`job:${job}`, 'A background job failed', { job, message });
    return NextResponse.json({ error: 'job failed', job }, { status: 500 });
  }
}

function countFailed(summary: unknown): number {
  if (!summary || typeof summary !== 'object') return 0;
  let total = 0;
  for (const [key, value] of Object.entries(summary as Record<string, unknown>)) {
    if (key === 'failed' && typeof value === 'number') total += value;
    else if (value && typeof value === 'object' && !Array.isArray(value)) total += countFailed(value);
  }
  return total;
}
