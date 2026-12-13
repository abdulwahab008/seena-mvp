// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backendFetch, resetCutOffReportsForTests, rowsCutOffAt } from './backend-fetch';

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

/** An answer of rows `first` to `last`, as the database API labels it; `total` is given only when a count was asked for. */
function rows(first: number, last: number, total: number | '*' = '*', status = 200) {
  return new Response('[]', { status, headers: { 'content-range': `${first}-${last}/${total}` } });
}

describe('rowsCutOffAt', () => {
  const list = `${BASE}/rest/v1/student?select=id%2Cname_en&status=eq.active`;

  it('sees a list with no limit that came back with exactly the most the API returns', () => {
    expect(rowsCutOffAt('GET', list, undefined, rows(0, 999))).toBe(1000);
  });

  it('sees a request for more than the API will ever return', () => {
    // .limit(20000) is answered with 1,000 rows and no complaint
    expect(rowsCutOffAt('GET', `${list}&limit=20000`, undefined, rows(0, 999))).toBe(1000);
  });

  it('sees a function that returns rows', () => {
    expect(rowsCutOffAt('POST', `${BASE}/rest/v1/rpc/defaulter_list`, { method: 'POST', body: '{}' }, rows(0, 999))).toBe(1000);
  });

  it('leaves a short answer alone', () => {
    expect(rowsCutOffAt('GET', list, undefined, rows(0, 998))).toBeNull();
    expect(rowsCutOffAt('GET', list, undefined, rows(0, 0))).toBeNull();
    // an empty answer is labelled "*/*"
    expect(rowsCutOffAt('GET', list, undefined, new Response('[]', { headers: { 'content-range': '*/*' } }))).toBeNull();
  });

  it('leaves a page that was asked for alone', () => {
    // .range(0, 999), .range(1000, 1999) and .limit(1000): the caller chose the size
    expect(rowsCutOffAt('GET', `${list}&offset=0&limit=1000`, undefined, rows(0, 999))).toBeNull();
    expect(rowsCutOffAt('GET', `${list}&offset=1000&limit=1000`, undefined, rows(1000, 1999))).toBeNull();
    expect(rowsCutOffAt('GET', `${list}&limit=1000`, undefined, rows(0, 999))).toBeNull();
    expect(rowsCutOffAt('GET', list, { headers: { Range: '0-999' } }, rows(0, 999))).toBeNull();
  });

  it('is not misled by a limit on an embedded list', () => {
    // .limit(5, { referencedTable: 'enrolment' }) limits the children, not the students
    expect(rowsCutOffAt('GET', `${list}&enrolment.limit=5`, undefined, rows(0, 999))).toBe(1000);
  });

  it('trusts an exact count: all there is, or not', () => {
    expect(rowsCutOffAt('GET', list, undefined, rows(0, 999, 1000))).toBeNull();
    expect(rowsCutOffAt('GET', list, undefined, rows(0, 999, 4321))).toBe(1000);
  });

  it('ignores a count with no rows, a failed request and an answer with no label', () => {
    expect(rowsCutOffAt('HEAD', list, { method: 'HEAD' }, rows(0, 999, 4321))).toBeNull();
    expect(rowsCutOffAt('GET', list, undefined, rows(0, 999, '*', 500))).toBeNull();
    expect(rowsCutOffAt('GET', list, undefined, new Response('[]'))).toBeNull();
  });

  it('uses the cap the project is set to', () => {
    expect(rowsCutOffAt('GET', list, undefined, rows(0, 499), 500)).toBe(500);
    expect(rowsCutOffAt('GET', list, undefined, rows(0, 999), 5000)).toBeNull();
    vi.stubEnv('API_MAX_ROWS', '250');
    expect(rowsCutOffAt('GET', list, undefined, rows(0, 249))).toBe(250);
    vi.unstubAllEnvs();
  });
});

describe('backendFetch, when a list comes back cut off', () => {
  let written: ReturnType<typeof vi.spyOn>;
  const reports = () =>
    written.mock.calls.map((c) => JSON.parse(String(c[0])) as Record<string, unknown>).filter((line) => line.event === 'read_cut_off_at_row_limit');

  beforeEach(() => {
    resetCutOffReportsForTests();
    written = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => written.mockRestore());

  it('passes the answer on unchanged and reports the table and columns, never the filters', async () => {
    const send = vi.fn(async () => rows(0, 999));
    const response = await backendFetch({ rendering: true }, send as unknown as typeof fetch)(`${BASE}/rest/v1/guardian?select=id%2Cname_en&phone_e164=eq.%2B923001234567`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-range')).toBe('0-999/*');
    expect(reports()).toEqual([expect.objectContaining({ resource: 'guardian', select: 'id,name_en', rows: 1000 })]);
    expect(JSON.stringify(reports())).not.toContain('923001234567');
  });

  it('reports a function that returned exactly the most the API returns', async () => {
    const send = vi.fn(async () => rows(0, 999));
    await backendFetch({ rendering: false }, send as unknown as typeof fetch)(`${BASE}/rest/v1/rpc/defaulter_list`, { method: 'POST', body: '{}' });
    expect(reports()).toEqual([expect.objectContaining({ resource: 'rpc/defaulter_list', rows: 1000 })]);
  });

  it('says it once, not on every request', async () => {
    const send = vi.fn(async () => rows(0, 999));
    const fetcher = backendFetch({ rendering: true }, send as unknown as typeof fetch);
    for (let i = 0; i < 5; i++) await fetcher(`${BASE}/rest/v1/student?select=id&status=eq.active`);
    await fetcher(`${BASE}/rest/v1/enrolment?select=id`);
    expect(reports().map((r) => r.resource)).toEqual(['student', 'enrolment']);
  });

  it('says nothing about a page that was asked for, or a list that fits', async () => {
    const fetcher = (answer: Response) => backendFetch({ rendering: true }, (async () => answer) as unknown as typeof fetch);
    await fetcher(rows(0, 999))(`${BASE}/rest/v1/student?select=id&offset=0&limit=1000`);
    await fetcher(rows(0, 41))(`${BASE}/rest/v1/student?select=id`);
    expect(reports()).toEqual([]);
  });
});

