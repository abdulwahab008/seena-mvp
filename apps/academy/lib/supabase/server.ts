import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { cookies, headers } from 'next/headers';
import { PATHNAME_HEADER } from '../auth/redirect';
import { env } from '../env';
import type { Database } from '../database.types';
import { failLoudly, type BackendReadError } from './strict-reads';

/**
 * True while a page (or a file download) is being produced, false inside a server action or an
 * API route. Pages read `data` and would show a failed read as "nothing here"; actions and API
 * routes look at `error` themselves and answer with their own message.
 */
async function isRenderingPage(): Promise<boolean> {
  try {
    const h = await headers();
    if (h.has('next-action')) return false;
    const path = h.get(PATHNAME_HEADER) ?? '';
    return path !== '' && !path.startsWith('/api/');
  } catch {
    // No request in scope (a build step or a background job): leave the client as it is.
    return false;
  }
}

/**
 * A read that gets no answer is given up on after this long. The database itself stops any
 * signed-in user's statement after 8 seconds, so a read still waiting at 20 is waiting on a
 * connection that is going nowhere, and without a limit the page simply hangs.
 */
const READ_TIMEOUT_MS = 20_000;

/**
 * The fetch every server-side client uses.
 *
 * Reads of the database API (GET and HEAD under /rest/v1/) get the time limit above, and one more
 * try when the gateway in front of the database could not pass the request on (502, 504); the
 * client already retries a refused connection and a 503 by itself. Writes are sent once and
 * unchanged: one may have been carried out before the gateway gave up, and some take long on
 * purpose.
 */
const backendFetch: typeof fetch = async (input, init) => {
  const method = (init?.method ?? 'GET').toUpperCase();
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if ((method !== 'GET' && method !== 'HEAD') || !url.includes('/rest/v1/')) return fetch(input, init);

  const attempt = async () => {
    const timeout = AbortSignal.timeout(READ_TIMEOUT_MS);
    const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    try {
      return await fetch(input, { ...init, signal });
    } catch (error) {
      if (!timeout.aborted) throw error;
      // Named as an abort so that the client reports it at once instead of waiting three more times.
      const gaveUp = new Error(`no answer from the database within ${READ_TIMEOUT_MS / 1000} seconds`);
      gaveUp.name = 'AbortError';
      throw gaveUp;
    }
  };

  const response = await attempt();
  if (response.status !== 502 && response.status !== 504) return response;
  await response.arrayBuffer().catch(() => undefined);
  return attempt();
};

/** One line per failed read in the server log, so the reference on the error screen can be traced. */
function reportReadFailure(failure: BackendReadError) {
  console.error(
    JSON.stringify({ level: 'error', event: 'backend_read_failed', status: failure.status, code: failure.code ?? null, message: failure.message }),
  );
}

/**
 * Server client for Server Components / Route Handlers / Server Actions.
 * Runs as the signed-in user (RLS-enforced via their JWT) — never use the
 * service-role key here.
 *
 * While a page is being rendered, a read the database could not answer (unreachable, timed out,
 * or a query that no longer fits the schema) throws instead of coming back as `data: null`, so
 * the page shows the error screen rather than an empty list. See ./strict-reads.ts.
 *
 * `failedReads: 'return'` gives the plain client back, for the rare read that has a fallback of its
 * own and must not take the page down (the feature flags in the staff shell are the example).
 */
export async function supabaseServer(options: { failedReads?: 'throw' | 'return' } = {}) {
  const cookieStore = await cookies();
  const client = createServerClient<Database>(
    env().NEXT_PUBLIC_SUPABASE_URL,
    env().NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      global: { fetch: backendFetch },
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (cookiesToSet) => {
          try {
            for (const { name, value, options } of cookiesToSet) {
              cookieStore.set(name, value, options);
            }
          } catch {
            // Called from a Server Component (not a Route Handler/Action) —
            // middleware refreshes the session instead. Safe to ignore.
          }
        },
      },
    },
  );
  if (options.failedReads === 'return') return client;
  return (await isRenderingPage()) ? failLoudly(client, reportReadFailure) : client;
}

/**
 * Service-role client. Bypasses RLS entirely — only for trusted server-side
 * operations that must cross tenant boundaries (e.g. tenant provisioning
 * before any user has an assigned tenant_id). Never expose to a request
 * handler that echoes untrusted input straight into a query.
 */
export function supabaseServiceRole() {
  return createClient<Database>(env().NEXT_PUBLIC_SUPABASE_URL, env().SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });
}
