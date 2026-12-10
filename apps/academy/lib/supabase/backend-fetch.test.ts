// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { backendFetch } from './backend-fetch';

const BASE = 'http://127.0.0.1:54321';

/** A back end that answers with the given statuses, in order. */
function answering(...statuses: number[]) {
  const send = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(statuses.length > 1 ? '{}' : '[]', { status: statuses.shift() ?? 200 }));
  return send;
}

describe('backendFetch', () => {
  it('tries a read once more when the gateway could not pass it on', async () => {
    for (const status of [502, 504]) {
      const send = answering(status, 200);
      const response = await backendFetch({ rendering: false }, send as unknown as typeof fetch)(`${BASE}/rest/v1/student?select=id`);
      expect(response.status).toBe(200);
      expect(send).toHaveBeenCalledTimes(2);
    }
  });

  it('gives a read a time limit', async () => {
    const send = answering(200);
    await backendFetch({ rendering: true }, send as unknown as typeof fetch)(`${BASE}/rest/v1/student?select=id`);
    expect(send.mock.calls[0]![1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it('while a page is rendering, tries a function once more after a 502', async () => {
    const send = answering(502, 200);
    const response = await backendFetch({ rendering: true }, send as unknown as typeof fetch)(`${BASE}/rest/v1/rpc/dashboard_summary`, { method: 'POST', body: '{}' });
    expect(response.status).toBe(200);
    expect(send).toHaveBeenCalledTimes(2);
    // sent as it was: no time limit is added to a function call
    expect(send.mock.calls[0]![1]?.signal).toBeUndefined();
  });

  it('but not after a 504, when the function may still be running', async () => {
    const send = answering(504, 200);
    const response = await backendFetch({ rendering: true }, send as unknown as typeof fetch)(`${BASE}/rest/v1/rpc/dashboard_summary`, { method: 'POST', body: '{}' });
    expect(response.status).toBe(504);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('never repeats a function called from a server action or an API route', async () => {
    const send = answering(502, 200);
    const response = await backendFetch({ rendering: false }, send as unknown as typeof fetch)(`${BASE}/rest/v1/rpc/record_payment`, { method: 'POST', body: '{}' });
    expect(response.status).toBe(502);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('never repeats a write to a table, a sign-in or a file upload, rendering or not', async () => {
    const cases: [string, string][] = [
      ['POST', `${BASE}/rest/v1/fee_payment`],
      ['PATCH', `${BASE}/rest/v1/student?id=eq.1`],
      ['DELETE', `${BASE}/rest/v1/homework?id=eq.1`],
      ['POST', `${BASE}/auth/v1/token?grant_type=password`],
      ['POST', `${BASE}/storage/v1/object/branding/logo.png`],
    ];
    for (const [method, url] of cases) {
      const send = answering(502, 200);
      const response = await backendFetch({ rendering: true }, send as unknown as typeof fetch)(url, { method, body: '{}' });
      expect(response.status).toBe(502);
      expect(send).toHaveBeenCalledTimes(1);
    }
  });
});
