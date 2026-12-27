import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { cookies, headers } from 'next/headers';
import { PATHNAME_HEADER } from '../auth/redirect';
import { env } from '../env';
import type { Database } from '../database.types';
import { backendFetch } from './backend-fetch';
import { withRequestMemo } from './request-memo';
import { failLoudly, type BackendReadError } from './strict-reads';
import { logEvent } from '@/lib/observability/log';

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

/** One line per failed read in the server log, so the reference on the error screen can be traced. */
function reportReadFailure(failure: BackendReadError) {
  logEvent('error', 'backend_read_failed', { status: failure.status, code: failure.code ?? null, message: failure.message });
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
  const rendering = await isRenderingPage();
  const client = createServerClient<Database>(
    env().NEXT_PUBLIC_SUPABASE_URL,
    env().NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      // While a page is rendering, an identical read is made once and reused (request-memo.ts).
      global: { fetch: rendering ? withRequestMemo(backendFetch({ rendering })) : backendFetch({ rendering }) },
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
  return rendering ? failLoudly(client, reportReadFailure) : client;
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
