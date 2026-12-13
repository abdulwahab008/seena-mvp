import { NextResponse } from 'next/server';
import { sendAlert } from './alert';
import { logEvent, messageOf } from './log';

/**
 * Answers an API request that failed on our side, and writes down why.
 *
 * Route handlers used to answer 500/502/503 with a short sentence for the user and nothing for the
 * team. `cause` is the error that was caught (or null when the route itself decided to refuse);
 * it goes to the log, never into the response.
 */
export async function failed(source: string, cause: unknown, body: Record<string, unknown>, status = 500): Promise<NextResponse> {
  const fields = { source, status, message: cause == null ? String(body.error ?? body.code ?? '') : messageOf(cause) };
  logEvent('error', 'api_request_failed', fields);
  await sendAlert(`api:${source}:${status}`, 'An API request failed', fields);
  return NextResponse.json(body, { status });
}
