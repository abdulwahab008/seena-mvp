import { sendAlert } from './alert';
import { logEvent, messageOf, pathOnly } from './log';

// What Next hands to instrumentation.ts when a page, route handler, server action or the
// middleware throws. Declared here (not imported from 'next') so this file has no dependencies.
export type FailedRequest = { path: string; method: string; headers?: unknown };
export type FailedContext = {
  routerKind?: string;
  routePath?: string;
  routeType?: string;
  renderSource?: string;
  revalidateReason?: string;
};

/**
 * Records a request that ended in an error screen or a 500.
 *
 * `reference` is the same number the error screen shows the user ("Reference: 3991491555"), so a
 * screenshot from a school can be matched to this line. Headers are never written: they hold the
 * session cookie.
 */
export async function reportRequestError(error: unknown, request: FailedRequest, context: FailedContext): Promise<void> {
  const digest = error && typeof error === 'object' && 'digest' in error ? String((error as { digest: unknown }).digest) : null;
  const name = error instanceof Error ? error.name : typeof error;
  const fields = {
    reference: digest,
    name,
    message: messageOf(error),
    method: request.method,
    path: pathOnly(request.path),
    route: context.routePath ?? null,
    kind: context.routeType ?? null,
    source: context.renderSource ?? null,
  };
  logEvent('error', 'request_failed', fields);
  await sendAlert(`request:${context.routePath ?? pathOnly(request.path)}:${name}`, 'A page or request failed', fields);
}
