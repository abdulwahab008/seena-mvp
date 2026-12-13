/**
 * A read that failed must not look like "no records".
 *
 * The database client never throws: a query that could not be answered comes back as
 * `{ data: null, error }`, and almost every page reads only `data`. So when the database timed
 * out, was unreachable, or rejected a query that no longer matches the schema, the page rendered
 * "No students yet" as if the school were empty (audit finding ARCH-03).
 *
 * `failLoudly()` wraps a client so that, while a PAGE is being rendered, those failures throw
 * instead. The error screen (app/**\/error.tsx) then says the page could not be loaded and offers
 * "Try again".
 *
 * What still comes back as an ordinary `error`, exactly as before:
 *   - anything a page can legitimately expect: no row for `.single()`, a refusal (42501), a
 *     validation message raised by a database function, a bad id in the address;
 *   - everything inside a server action or an API route, which report their own failures.
 */

/** Thrown in place of a result that would otherwise have been read as "no data". */
export class BackendReadError extends Error {
  readonly status: number;
  readonly code: string | undefined;

  constructor(what: string, status: number, code: string | undefined, detail: string) {
    super(`Could not read ${what}: ${detail || 'the request failed'}`);
    this.name = 'BackendReadError';
    this.status = status;
    this.code = code;
  }
}

type QueryError = { message?: string; code?: string | null } | null | undefined;

/**
 * The database or the gateway in front of it could not do the work: lost connection (08), out of
 * resources (53, except 53400 which our own functions raise for a configured limit), cancelled or
 * timed out (57), system and internal errors (58, XX), and PostgREST's own connection errors
 * (PGRST000 to PGRST003).
 */
const INFRASTRUCTURE = /^(08|57|58|XX|PGRST00)|^53(?!400)/;

/**
 * The query itself is wrong for the schema as it stands: an unknown column, table or function, or
 * a relationship PostgREST cannot resolve. A page hit by one of these is broken, not empty.
 */
const BROKEN_QUERY = new Set(['42703', '42P01', '42883', 'PGRST200', 'PGRST201', 'PGRST202', 'PGRST203', 'PGRST204', 'PGRST205']);

/** Whether a result is a failure of the system rather than an answer a page should handle. */
export function isBackendFailure(error: QueryError, status: number | undefined): boolean {
  if (!error) return false;
  // The request never got an answer (connection refused, DNS, reset).
  if (status === 0) return true;
  const code = error.code ?? '';
  if (INFRASTRUCTURE.test(code) || BROKEN_QUERY.has(code)) return true;
  // A 5xx with no database error code is the gateway speaking (502, 503, 504), not the database.
  // Our own functions raise P0002 and 55000 on purpose, which arrive as 500 WITH a code, so a
  // status alone proves nothing.
  return (status ?? 0) >= 500 && code === '';
}

type Thenable = { then: (onFulfilled?: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) => unknown };
type BuilderLike = { url?: URL | string; method?: string };

function describe(builder: BuilderLike): string {
  try {
    const url = typeof builder.url === 'string' ? new URL(builder.url) : builder.url;
    return `${builder.method ?? 'GET'} ${url?.pathname.replace(/^\/rest\/v1/, '') ?? 'query'}`;
  } catch {
    return 'query';
  }
}

function isThenable(value: object): value is Thenable {
  return typeof (value as { then?: unknown }).then === 'function';
}

/** Query builders and schema-scoped clients: the objects whose results must be checked. */
function isQueryObject(value: unknown): value is object {
  if (value === null || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return typeof v.then === 'function' ? 'url' in v : typeof v.select === 'function' || (typeof v.from === 'function' && typeof v.rpc === 'function');
}

function guard<T extends object>(target: T, onFailure: (error: BackendReadError) => void): T {
  return new Proxy(target, {
    get(obj, prop) {
      const value = Reflect.get(obj, prop, obj) as unknown;

      if (prop === 'then' && isThenable(obj)) {
        return (onFulfilled?: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) =>
          Promise.resolve(obj as PromiseLike<unknown>)
            .then((result) => {
              const r = result as { error?: QueryError; status?: number } | null;
              if (r && isBackendFailure(r.error, r.status)) {
                const failure = new BackendReadError(describe(obj as BuilderLike), r.status ?? 0, r.error?.code ?? undefined, r.error?.message ?? '');
                onFailure(failure);
                throw failure;
              }
              return result;
            })
            .then(onFulfilled, onRejected);
      }

      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        const out = (value as (...a: unknown[]) => unknown).apply(obj, args);
        return isQueryObject(out) ? guard(out, onFailure) : out;
      };
    },
  });
}

/**
 * Returns `client` with its database reads (`from`, `rpc`, `schema`) checked as described above.
 * Auth, storage and realtime are untouched.
 */
export function failLoudly<T extends object>(client: T, onFailure: (error: BackendReadError) => void = () => {}): T {
  return new Proxy(client, {
    get(obj, prop) {
      const value = Reflect.get(obj, prop, obj) as unknown;
      if ((prop === 'from' || prop === 'rpc' || prop === 'schema') && typeof value === 'function') {
        return (...args: unknown[]) => {
          const out = (value as (...a: unknown[]) => unknown).apply(obj, args);
          return isQueryObject(out) ? guard(out, onFailure) : out;
        };
      }
      // Methods keep their own `this`, so the client's internals never see the wrapper.
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(obj) : value;
    },
  });
}
