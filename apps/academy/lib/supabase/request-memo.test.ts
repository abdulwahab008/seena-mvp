// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { invalidates, memoKey, reusable, withRequestMemo } from './request-memo';

const BASE = 'http://127.0.0.1:54321';
const asUser = (token: string) => ({ headers: { authorization: `Bearer ${token}`, apikey: 'anon' } });

function backend() {
  let calls = 0;
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    calls += 1;
    return new Response(JSON.stringify({ call: calls, url: String(input) }), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  return { fetcher: fetcher as unknown as typeof fetch, count: () => fetcher.mock.calls.length };
}

describe('which requests are reused', () => {
  it('the "who is this user" call and the set-up tables, read-only', () => {
    expect(reusable('GET', `${BASE}/auth/v1/user`)).toEqual({ kind: 'auth-user' });
    expect(reusable('GET', `${BASE}/rest/v1/app_user?select=app_role&user_id=eq.1`)).toEqual({ kind: 'table', table: 'app_user' });
    expect(reusable('HEAD', `${BASE}/rest/v1/campus?select=id`)).toEqual({ kind: 'table', table: 'campus' });
  });

  it('nothing else: not other tables, not functions, not writes', () => {
    expect(reusable('GET', `${BASE}/rest/v1/student?select=id`)).toBeNull();
    expect(reusable('GET', `${BASE}/rest/v1/fee_payment?select=id`)).toBeNull();
    expect(reusable('POST', `${BASE}/rest/v1/rpc/resolved_features`)).toBeNull();
    expect(reusable('POST', `${BASE}/rest/v1/app_user`)).toBeNull();
    expect(reusable('GET', `${BASE}/auth/v1/settings`)).toBeNull();
    expect(reusable('GET', 'not a url')).toBeNull();
  });

  it('a sign-in, a sign-out or a write to a set-up table throws the answers away', () => {
    expect(invalidates('POST', `${BASE}/auth/v1/token?grant_type=password`)).toBe(true);
    expect(invalidates('POST', `${BASE}/auth/v1/logout`)).toBe(true);
    expect(invalidates('PATCH', `${BASE}/rest/v1/app_user?user_id=eq.1`)).toBe(true);
    expect(invalidates('POST', `${BASE}/rest/v1/rpc/record_payment`)).toBe(false);
    expect(invalidates('POST', `${BASE}/rest/v1/student`)).toBe(false);
    expect(invalidates('GET', `${BASE}/rest/v1/app_user`)).toBe(false);
  });
});

describe('withRequestMemo', () => {
  it('asks once, however many parts of the page ask', async () => {
    const { fetcher, count } = backend();
    const memo = new Map();
    const f = withRequestMemo(fetcher, () => memo);
    const url = `${BASE}/auth/v1/user`;

    const answers = await Promise.all(Array.from({ length: 17 }, () => f(url, asUser('token-a')).then((r) => r.json())));

    expect(count()).toBe(1);
    expect(new Set(answers.map((a) => a.call))).toEqual(new Set([1]));
  });

  it('gives every caller its own readable answer', async () => {
    const { fetcher } = backend();
    const memo = new Map();
    const f = withRequestMemo(fetcher, () => memo);
    const url = `${BASE}/rest/v1/app_user?select=app_role`;
    const first = await f(url, asUser('t'));
    const second = await f(url, asUser('t'));
    expect(await first.json()).toEqual(await second.json());
    expect(second.headers.get('content-type')).toBe('application/json');
  });

  it('never hands one user the answer meant for another', async () => {
    const { fetcher, count } = backend();
    const memo = new Map();
    const f = withRequestMemo(fetcher, () => memo);
    const url = `${BASE}/rest/v1/app_user?select=app_role`;
    const a = await (await f(url, asUser('token-a'))).json();
    const b = await (await f(url, asUser('token-b'))).json();
    expect(count()).toBe(2);
    expect(a.call).not.toBe(b.call);
    expect(memoKey('GET', url, new Headers(asUser('token-a').headers))).not.toBe(memoKey('GET', url, new Headers(asUser('token-b').headers)));
  });

  it('treats a different question as a different question', async () => {
    const { fetcher, count } = backend();
    const memo = new Map();
    const f = withRequestMemo(fetcher, () => memo);
    await f(`${BASE}/rest/v1/campus?select=id`, asUser('t'));
    await f(`${BASE}/rest/v1/campus?select=id,name`, asUser('t'));
    await f(`${BASE}/rest/v1/campus?select=id`, { headers: { ...asUser('t').headers, accept: 'application/vnd.pgrst.object+json' } });
    expect(count()).toBe(3);
  });

  it('does not touch anything that is not a set-up read', async () => {
    const { fetcher, count } = backend();
    const memo = new Map();
    const f = withRequestMemo(fetcher, () => memo);
    await f(`${BASE}/rest/v1/student?select=id`, asUser('t'));
    await f(`${BASE}/rest/v1/student?select=id`, asUser('t'));
    await f(`${BASE}/rest/v1/rpc/dashboard_summary`, { method: 'POST', ...asUser('t') });
    await f(`${BASE}/rest/v1/rpc/dashboard_summary`, { method: 'POST', ...asUser('t') });
    expect(count()).toBe(4);
    expect(memo.size).toBe(0);
  });

  it('asks again after a sign-in or a write to a set-up table', async () => {
    const { fetcher, count } = backend();
    const memo = new Map();
    const f = withRequestMemo(fetcher, () => memo);
    await f(`${BASE}/auth/v1/user`, asUser('t'));
    await f(`${BASE}/rest/v1/app_user?select=app_role`, asUser('t'));
    await f(`${BASE}/rest/v1/app_user?user_id=eq.1`, { method: 'PATCH', ...asUser('t') });
    await f(`${BASE}/auth/v1/user`, asUser('t'));
    await f(`${BASE}/rest/v1/app_user?select=app_role`, asUser('t'));
    expect(count()).toBe(5);
  });

  it('does not keep a failure: the next caller asks again', async () => {
    const memo = new Map();
    const responses = [new Response('{"message":"upstream"}', { status: 502 }), new Response('[]', { status: 200 })];
    const fetcher = vi.fn(async () => responses.shift()!) as unknown as typeof fetch;
    const f = withRequestMemo(fetcher, () => memo);
    expect((await f(`${BASE}/rest/v1/campus?select=id`, asUser('t'))).status).toBe(502);
    expect((await f(`${BASE}/rest/v1/campus?select=id`, asUser('t'))).status).toBe(200);

    const failing = vi.fn(async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    const g = withRequestMemo(failing, () => memo);
    await expect(g(`${BASE}/auth/v1/user`, asUser('t'))).rejects.toThrow('fetch failed');
    await expect(g(`${BASE}/auth/v1/user`, asUser('t'))).rejects.toThrow('fetch failed');
    expect(failing).toHaveBeenCalledTimes(2);
  });

  it('shares nothing when there is no page render to belong to', async () => {
    const { fetcher, count } = backend();
    // the default memo: outside a render React gives a new map on every call
    const f = withRequestMemo(fetcher);
    await f(`${BASE}/auth/v1/user`, asUser('t'));
    await f(`${BASE}/auth/v1/user`, asUser('t'));
    expect(count()).toBe(2);
  });
});
