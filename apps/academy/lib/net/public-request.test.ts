// @vitest-environment node
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { isPublicIp } from './public-address';
import { AddressRefused, publicFetch, type RequestPolicy } from './public-request';

// A server on this machine stands in for "something inside the private network". The real policy
// must never reach it; a relaxed policy is used only to prove the request itself works.
const seen: { method: string; url: string; body: string }[] = [];
let server: http.Server;
let port = 0;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ method: req.method ?? '', url: req.url ?? '', body });
      if (req.url?.startsWith('/redirect')) return void res.writeHead(302, { location: `http://127.0.0.1:${port}/secret` }).end();
      if (req.url?.startsWith('/big')) return void res.writeHead(200).end('x'.repeat(300_000));
      if (req.url?.startsWith('/slow')) return; // never answers
      res.writeHead(200, { 'content-type': 'text/plain' }).end(`OK ${req.method} ${body}`);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  seen.length = 0;
});

const ANYWHERE: RequestPolicy = { allowAddress: () => true, allowHttp: true };
/** The real address rule, with plain http allowed so that the local server could be reached if the rule let it. */
const REAL_RULE_OVER_HTTP: RequestPolicy = { allowAddress: isPublicIp, allowHttp: true };

describe('publicFetch, as the app uses it', () => {
  it('refuses a private address written as a number, without connecting', async () => {
    await expect(publicFetch(`https://127.0.0.1:${port}/x`)).rejects.toBeInstanceOf(AddressRefused);
    await expect(publicFetch('https://169.254.169.254/latest/meta-data/')).rejects.toBeInstanceOf(AddressRefused);
    await expect(publicFetch('https://[::1]/x')).rejects.toBeInstanceOf(AddressRefused);
    expect(seen).toEqual([]);
  });

  it('refuses anything that is not https', async () => {
    await expect(publicFetch(`http://127.0.0.1:${port}/x`)).rejects.toThrow(/https/);
    expect(seen).toEqual([]);
  });

  it('refuses a NAME that resolves to a private address, at the moment of connecting', async () => {
    // "localhost" is a name, so only the check inside the connection can catch it.
    await expect(publicFetch(`http://localhost:${port}/x`, {}, REAL_RULE_OVER_HTTP)).rejects.toBeInstanceOf(AddressRefused);
    expect(seen).toEqual([]);
  });
});

describe('publicFetch, the request itself (address rule relaxed for the test)', () => {
  it('sends a GET and a POST and returns the answer', async () => {
    const get = await publicFetch(`http://127.0.0.1:${port}/send?to=92300`, { method: 'GET' }, ANYWHERE);
    expect(get.status).toBe(200);
    expect(await get.text()).toBe('OK GET ');
    const post = await publicFetch(`http://localhost:${port}/send`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ to: '92300', msg: 'Fee due' }) }, ANYWHERE);
    expect(await post.text()).toBe('OK POST to=92300&msg=Fee+due');
    expect(seen.map((s) => `${s.method} ${s.url}`)).toEqual(['GET /send?to=92300', 'POST /send']);
  });

  it('hands a redirect back and does not follow it', async () => {
    const answer = await publicFetch(`http://127.0.0.1:${port}/redirect`, {}, ANYWHERE);
    expect(answer.status).toBe(302);
    expect(answer.headers.get('location')).toContain('/secret');
    expect(seen.map((s) => s.url)).toEqual(['/redirect']);
  });

  it('keeps at most 64 KB of a long answer', async () => {
    const answer = await publicFetch(`http://127.0.0.1:${port}/big`, {}, ANYWHERE);
    const text = await answer.text();
    expect(text.length).toBeGreaterThan(0);
    expect(text.length).toBeLessThanOrEqual(64 * 1024);
  });

  it('stops when the caller gives up', async () => {
    await expect(publicFetch(`http://127.0.0.1:${port}/slow`, { signal: AbortSignal.timeout(200) }, ANYWHERE)).rejects.toThrow();
  });
});
