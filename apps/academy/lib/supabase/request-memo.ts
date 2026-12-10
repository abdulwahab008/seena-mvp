import { cache } from 'react';

// One page asks the database the same question more than once: the layout, the page and most
// helpers each look up the signed-in user, the school and the campuses for themselves. While one
// page is being rendered the answer cannot change, so the first answer is reused.
//
// The framework used to do this by itself for every identical read. It stops doing so for a
// request that carries a time limit, and every database read now carries one (backend-fetch.ts),
// so this file puts the behaviour back, and adds one safeguard the framework never had: a write
// made through the same client throws the stored answers away.
//
// It sits under the Supabase client's fetch, so every existing call site benefits without being
// edited. It only ever applies while a page is being rendered: React's cache() hands back the same
// map for the whole of one render and a brand-new map everywhere else (server actions, API routes,
// the middleware), so nothing is shared between requests or users.

type Stored = { status: number; statusText: string; headers: [string, string][]; body: ArrayBuffer };
type Memo = Map<string, Promise<Stored>>;

const memoForThisRender = cache((): Memo => new Map());

export type Reusable = 'auth-user' | 'database-read';

function pathOf(url: string): string | null {
  try {
    return new URL(url).pathname;
  } catch {
    return null;
  }
}

/**
 * Says whether a request is a plain read whose answer can be reused for the rest of the render:
 * "who is this user", and any GET or HEAD of the database API. Writes, database functions called
 * by POST, file storage and everything else are never reused.
 */
export function reusable(method: string, url: string): Reusable | null {
  if (method !== 'GET' && method !== 'HEAD') return null;
  const path = pathOf(url);
  if (path === null) return null;
  if (path.endsWith('/auth/v1/user')) return method === 'GET' ? 'auth-user' : null;
  return path.includes('/rest/v1/') ? 'database-read' : null;
}

/** The request, as far as the answer depends on it: the address and every header. */
export function memoKey(method: string, url: string, headers: Headers): string {
  const parts: string[] = [];
  headers.forEach((value, name) => parts.push(`${name.toLowerCase()}=${value}`));
  parts.sort();
  return `${method} ${url}\n${parts.join('\n')}`;
}

/**
 * True for a request after which a stored answer may be out of date: signing in or out,
 * refreshing the token, changing the password, and any insert, update or delete on a table.
 *
 * A database function (POST /rest/v1/rpc/...) does not count. Almost every one a page calls while
 * rendering only reads, pages call them between their reads, and the framework's own reuse never
 * looked at them either; counting them would throw the answers away on nearly every page.
 */
export function invalidates(method: string, url: string): boolean {
  if (method === 'GET' || method === 'HEAD') return false;
  const path = pathOf(url);
  if (path === null) return true;
  if (path.includes('/auth/v1/')) return true;
  return path.includes('/rest/v1/') && !path.includes('/rest/v1/rpc/');
}

function toResponse(stored: Stored): Response {
  // A 204/304 must not be given a body, even an empty one.
  const body = stored.status === 204 || stored.status === 304 ? null : stored.body.slice(0);
  return new Response(body, { status: stored.status, statusText: stored.statusText, headers: stored.headers });
}

/**
 * Wraps a fetch so an identical read is made once per page render.
 * `memo` is only passed by the tests; in the app it is the per-render map.
 */
export function withRequestMemo(fetcher: typeof fetch, memo: () => Memo = memoForThisRender): typeof fetch {
  return async (input, init) => {
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (invalidates(method, url)) {
      memo().clear();
      return fetcher(input, init);
    }
    // A caller that brought its own way to cancel keeps its own request: cancelling a shared one
    // would cancel it for everybody else waiting on the same answer.
    if (!reusable(method, url) || init?.signal) return fetcher(input, init);

    const store = memo();
    const key = memoKey(method, url, new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)));
    let pending = store.get(key);
    if (!pending) {
      pending = fetcher(input, init).then(async (response) => ({
        status: response.status,
        statusText: response.statusText,
        headers: [...response.headers.entries()],
        body: await response.arrayBuffer(),
      }));
      store.set(key, pending);
      // An answer that is not a success is not kept: the next caller asks again.
      pending.then(
        (stored) => {
          if (stored.status >= 400 && store.get(key) === pending) store.delete(key);
        },
        () => {
          if (store.get(key) === pending) store.delete(key);
        },
      );
    }
    return toResponse(await pending);
  };
}
