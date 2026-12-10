import { logEvent } from '@/lib/observability/log';
import { alertInBackground } from '@/lib/observability/unexpected';

/**
 * A read that gets no answer is given up on after this long. The database itself stops any
 * signed-in user's statement after 8 seconds, so a read still waiting at 20 is waiting on a
 * connection that is going nowhere, and without a limit the page simply hangs.
 */
export const READ_TIMEOUT_MS = 20_000;

/**
 * The most rows the database API hands back for one request, however many were asked for: `max_rows`
 * in supabase/config.toml, "Max rows" in a hosted project's API settings. Both are 1,000 unless
 * someone changed them; API_MAX_ROWS says so if this project is set differently.
 */
export function apiRowCap(): number {
  const set = Number(process.env.API_MAX_ROWS);
  return Number.isInteger(set) && set > 0 ? set : 1000;
}

/**
 * Whether an answer was cut off at that cap.
 *
 * The API does not say so when it stops: a list of 4,000 rows asked for without a limit arrives as
 * 1,000 rows and a success. What gives it away is an answer of exactly the cap to a request that
 * set no limit of its own, or set one above the cap (`.limit(20000)` is still answered with 1,000).
 * A request for a page (`.range()`, `.limit()` at or under the cap) got what it asked for, and so
 * did one whose exact count says there were no more rows.
 *
 * Returns the number of rows that arrived, or null when nothing was cut off. A table that holds
 * exactly the cap is reported too: one more row and it would be cut, which is worth knowing.
 */
export function rowsCutOffAt(method: string, url: string, init: RequestInit | undefined, response: Response, cap = apiRowCap()): number | null {
  if (method === 'HEAD' || !response.ok) return null;
  const range = /^(\d+)-(\d+)\/(\*|\d+)$/.exec(response.headers.get('content-range') ?? '');
  if (!range) return null;
  const [first, last] = [Number(range[1]), Number(range[2])];
  const rows = last - first + 1;
  if (rows !== cap) return null;
  if (range[3] !== '*' && Number(range[3]) <= last + 1) return null;
  if (new Headers(init?.headers).has('range')) return null;
  const asked = new URL(url).searchParams.get('limit');
  if (asked !== null && Number(asked) <= cap) return null;
  return rows;
}

const REPORT_EVERY_MS = 10 * 60 * 1000;
const lastReported = new Map<string, number>();

export function resetCutOffReportsForTests(): void {
  lastReported.clear();
}

/**
 * Says so, in the server log and to the alert channel, when a list came back cut off. The same
 * read is reported at most once every ten minutes. Only the table or function and the columns
 * asked for are written down: the filters can hold names and numbers.
 */
function reportCutOff(url: string, rows: number): void {
  const { pathname, searchParams } = new URL(url);
  const resource = pathname.slice(pathname.indexOf('/rest/v1/') + '/rest/v1/'.length);
  const select = searchParams.get('select')?.slice(0, 300) ?? null;
  const key = `${resource}:${select ?? ''}`;
  const now = Date.now();
  const previous = lastReported.get(key);
  if (previous !== undefined && now - previous < REPORT_EVERY_MS) return;
  if (lastReported.size > 500) lastReported.clear();
  lastReported.set(key, now);
  logEvent('error', 'read_cut_off_at_row_limit', { resource, select, rows });
  alertInBackground(`row_limit:${key.slice(0, 120)}`, 'A list came back cut off at the row limit, so a screen is showing only part of it', { resource, select, rows });
}

type Kind = 'read' | 'function' | 'other';

function kindOf(method: string, url: string): Kind {
  if (!url.includes('/rest/v1/')) return 'other';
  if (method === 'GET' || method === 'HEAD') return 'read';
  return method === 'POST' && url.includes('/rest/v1/rpc/') ? 'function' : 'other';
}

/**
 * The fetch every server-side client uses.
 *
 * Reads of the database API (GET and HEAD under /rest/v1/) get the time limit above, and one more
 * try when the gateway in front of the database could not pass the request on (502, 504); the
 * client already retries a refused connection and a 503 by itself.
 *
 * While a page is being rendered (`rendering`), a database function that gets a 502 is also tried
 * once more. Most of what a page shows comes from functions, and the gateway does not retry a
 * POST itself, so one dropped connection used to blank a dashboard and would now put up the
 * error screen. A page is rendered again on every reload and prefetch, so anything it calls while
 * rendering already has to be safe to repeat. A 504 is not retried: the function may still be
 * running.
 *
 * Everything else, and every function called from a server action or an API route, is sent once
 * and unchanged: it may have been carried out before the gateway gave up.
 *
 * Every read, and every function that returns rows, is also checked for an answer cut off at the
 * API's row cap (see rowsCutOffAt). The answer is passed on as it is; the cut is reported, so a
 * list that has quietly outgrown one request is found by the team and not by a parent.
 */
export function backendFetch(options: { rendering: boolean }, send: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const kind = kindOf(method, url);

    if (kind === 'other') return send(input, init);

    const checked = (response: Response): Response => {
      const rows = rowsCutOffAt(method, url, init, response);
      if (rows !== null) reportCutOff(url, rows);
      return response;
    };

    if (kind === 'function') {
      const response = await send(input, init);
      if (!options.rendering || response.status !== 502) return checked(response);
      await response.arrayBuffer().catch(() => undefined);
      return checked(await send(input, init));
    }

    const attempt = async () => {
      const timeout = AbortSignal.timeout(READ_TIMEOUT_MS);
      const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
      try {
        return await send(input, { ...init, signal });
      } catch (error) {
        if (!timeout.aborted) throw error;
        // Named as an abort so that the client reports it at once instead of waiting three more times.
        const gaveUp = new Error(`no answer from the database within ${READ_TIMEOUT_MS / 1000} seconds`);
        gaveUp.name = 'AbortError';
        throw gaveUp;
      }
    };

    const response = await attempt();
    if (response.status !== 502 && response.status !== 504) return checked(response);
    await response.arrayBuffer().catch(() => undefined);
    return checked(await attempt());
  };
}
