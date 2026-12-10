import { cache } from 'react';

// "Who is this user, which school, which campuses" is asked again by the layout, the page and
// most helpers: one page made 29 calls to the back end, 17 of them the same question. While one
// page is being rendered the answer cannot change, so the first answer is reused.
//
// This sits under the Supabase client's fetch, so every existing call site benefits without being
// edited. It only ever applies while a page is being rendered: React's cache() hands back the same
// map for the whole of one render and a brand-new map everywhere else (server actions, API routes,
// the middleware), so nothing is shared between requests or users.

type Stored = { status: number; statusText: string; headers: [string, string][]; body: ArrayBuffer };
type Memo = Map<string, Promise<Stored>>;

const memoForThisRender = cache((): Memo => new Map());

// The set-up reads. Nothing a page does while rendering changes them; a direct write to one of
// them through the same client clears the memo anyway (see below).
const SESSION_TABLES = new Set(['app_user', 'user_campus', 'campus', 'tenant']);

export type Reusable = { kind: 'auth-user' } | { kind: 'table'; table: string };

/** Says whether a request is one of the set-up reads, and which. Anything else is never reused. */
export function reusable(method: string, url: string): Reusable | null {
  if (method !== 'GET' && method !== 'HEAD') return null;
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return null;
  }
  if (path.endsWith('/auth/v1/user')) return method === 'GET' ? { kind: 'auth-user' } : null;
  const table = /\/rest\/v1\/([a-z_][a-z0-9_]*)$/.exec(path)?.[1];
  return table && SESSION_TABLES.has(table) ? { kind: 'table', table } : null;
}

/** The request, as far as the answer depends on it: the address and every header. */
export function memoKey(method: string, url: string, headers: Headers): string {
  const parts: string[] = [];
  headers.forEach((value, name) => parts.push(`${name.toLowerCase()}=${value}`));
  parts.sort();
  return `${method} ${url}\n${parts.join('\n')}`;
}

/** True for a request that could change what the set-up reads return. */
export function invalidates(method: string, url: string): boolean {
  if (method === 'GET' || method === 'HEAD') return false;
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return true;
  }
  // signing in or out, refreshing the token, changing the password
  if (path.includes('/auth/v1/')) return true;
  const table = /\/rest\/v1\/([a-z_][a-z0-9_]*)$/.exec(path)?.[1];
  return !!table && SESSION_TABLES.has(table);
}

function toResponse(stored: Stored): Response {
  // A 204/304 must not be given a body, even an empty one.
  const body = stored.status === 204 || stored.status === 304 ? null : stored.body.slice(0);
  return new Response(body, { status: stored.status, statusText: stored.statusText, headers: stored.headers });
}

/**
 * Wraps a fetch so the set-up reads are made once per page render.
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
    if (!reusable(method, url)) return fetcher(input, init);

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
