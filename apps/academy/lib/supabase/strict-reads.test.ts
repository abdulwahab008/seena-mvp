import { describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { BackendReadError, failLoudly, isBackendFailure } from './strict-reads';

/** A client whose every request gets the given answer, or fails to connect when `respond` throws. */
function clientAnswering(respond: (url: string, init?: RequestInit) => Response) {
  const calls: string[] = [];
  const fetchStub = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${String(input)}`);
    return respond(String(input), init);
  }) as typeof fetch;
  const client = createClient('http://db.test', 'anon-key', { auth: { persistSession: false }, global: { fetch: fetchStub } });
  return { client, calls };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('isBackendFailure', () => {
  it('treats a request that never got an answer as a failure', () => {
    expect(isBackendFailure({ message: 'TypeError: fetch failed' }, 0)).toBe(true);
  });

  it('treats timeouts, lost connections and exhausted resources as failures', () => {
    expect(isBackendFailure({ code: '57014', message: 'canceling statement due to statement timeout' }, 500)).toBe(true);
    expect(isBackendFailure({ code: '08006', message: 'connection failure' }, 503)).toBe(true);
    expect(isBackendFailure({ code: '53300', message: 'too many connections' }, 503)).toBe(true);
    expect(isBackendFailure({ code: 'PGRST002', message: 'Could not query the database for the schema cache' }, 503)).toBe(true);
    expect(isBackendFailure({ code: 'XX000', message: 'internal error' }, 500)).toBe(true);
  });

  it('treats a query that does not match the schema as a failure', () => {
    expect(isBackendFailure({ code: '42703', message: 'column student.nmae does not exist' }, 400)).toBe(true);
    expect(isBackendFailure({ code: 'PGRST200', message: 'Could not find a relationship' }, 400)).toBe(true);
    expect(isBackendFailure({ code: 'PGRST202', message: 'Could not find the function' }, 404)).toBe(true);
  });

  it('treats a gateway error (5xx with no database code) as a failure', () => {
    expect(isBackendFailure({ message: 'An invalid response was received from the upstream server' }, 502)).toBe(true);
  });

  it('leaves the answers a page is meant to handle alone', () => {
    expect(isBackendFailure(null, 200)).toBe(false);
    // No row for .single()
    expect(isBackendFailure({ code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' }, 406)).toBe(false);
    // Refused by a policy or a function
    expect(isBackendFailure({ code: '42501', message: 'FORBIDDEN' }, 403)).toBe(false);
    // Our own functions raise these on purpose; PostgREST reports them as 500
    expect(isBackendFailure({ code: 'P0002', message: 'STUDENT_NOT_FOUND' }, 500)).toBe(false);
    expect(isBackendFailure({ code: '55000', message: 'SESSION_CLOSED' }, 500)).toBe(false);
    expect(isBackendFailure({ code: '53400', message: 'LIMIT_REACHED' }, 500)).toBe(false);
    // A bad id typed into the address bar
    expect(isBackendFailure({ code: '22P02', message: 'invalid input syntax for type uuid' }, 400)).toBe(false);
    expect(isBackendFailure({ code: '23505', message: 'duplicate key' }, 409)).toBe(false);
  });
});

describe('failLoudly', () => {
  it('passes successful reads through unchanged, filters and all', async () => {
    const { client, calls } = clientAnswering(() => json(200, [{ id: 's1', name_en: 'Ayesha' }]));
    const strict = failLoudly(client);
    const { data, error } = await strict.from('student').select('id, name_en').eq('status', 'active').order('name_en').limit(5);
    expect(error).toBeNull();
    expect(data).toEqual([{ id: 's1', name_en: 'Ayesha' }]);
    expect(calls[0]).toContain('/rest/v1/student?select=id%2Cname_en&status=eq.active&order=name_en.asc&limit=5');
  });

  it('throws when the database timed out, instead of returning what looks like an empty list', async () => {
    const { client } = clientAnswering(() => json(500, { code: '57014', message: 'canceling statement due to statement timeout' }));
    const seen = vi.fn();
    const strict = failLoudly(client, seen);
    await expect(strict.from('student').select('id').eq('status', 'active')).rejects.toBeInstanceOf(BackendReadError);
    expect(seen).toHaveBeenCalledTimes(1);
    const failure = seen.mock.calls[0]![0] as BackendReadError;
    expect(failure.code).toBe('57014');
    expect(failure.status).toBe(500);
    expect(failure.message).toContain('GET /student');
  });

  it('throws when the database cannot be reached at all', async () => {
    const { client } = clientAnswering(() => {
      throw new TypeError('fetch failed');
    });
    // The client retries a failed read three times (1s, 2s, 4s) before giving up; switched off here to keep the test quick.
    await expect(failLoudly(client).from('student').select('id').retry(false)).rejects.toBeInstanceOf(BackendReadError);
  });

  it('throws for single-row reads, counts and function calls too', async () => {
    const { client } = clientAnswering(() => json(503, { code: 'PGRST002', message: 'schema cache' }));
    const strict = failLoudly(client);
    await expect(strict.from('tenant').select('id').maybeSingle().retry(false)).rejects.toBeInstanceOf(BackendReadError);
    await expect(strict.from('student').select('id', { count: 'exact', head: true }).retry(false)).rejects.toBeInstanceOf(BackendReadError);
    await expect(strict.rpc('resolved_features' as never)).rejects.toBeInstanceOf(BackendReadError);
    await expect(strict.schema('public').from('student').select('id').retry(false)).rejects.toBeInstanceOf(BackendReadError);
  });

  it('still returns ordinary refusals and "no row" as an error value, as pages expect', async () => {
    const refused = failLoudly(clientAnswering(() => json(403, { code: '42501', message: 'FORBIDDEN' })).client);
    const a = await refused.rpc('anything' as never);
    expect(a.error?.code).toBe('42501');

    const businessRule = failLoudly(clientAnswering(() => json(500, { code: 'P0002', message: 'STUDENT_NOT_FOUND' })).client);
    const b = await businessRule.rpc('anything' as never);
    expect(b.error?.message).toBe('STUDENT_NOT_FOUND');

    const noRow = failLoudly(clientAnswering(() => json(406, { code: 'PGRST116', message: 'no rows' })).client);
    const c = await noRow.from('student').select('id').eq('id', 'x').single();
    expect(c.data).toBeNull();
    expect(c.error?.code).toBe('PGRST116');

    const none = failLoudly(clientAnswering(() => json(200, [])).client);
    const d = await none.from('student').select('id').maybeSingle();
    expect(d).toMatchObject({ data: null, error: null });
  });

  it('leaves the rest of the client (sign-in, storage) as it was', () => {
    const { client } = clientAnswering(() => json(200, []));
    const strict = failLoudly(client);
    expect(strict.auth).toBe(client.auth);
    expect(typeof strict.storage.from).toBe('function');
  });
});
