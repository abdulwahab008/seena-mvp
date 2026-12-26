import { test, expect } from '@playwright/test';

// Audit fix REL-01: an address an uptime monitor can watch, with no sign-in and no secret.

test('the health check answers a signed-out caller and gives nothing private away', async ({ request }) => {
  const response = await request.get('/api/health', { maxRedirects: 0 });
  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toContain('no-store');

  const body = await response.json();
  expect(Object.keys(body).sort()).toEqual(['backgroundJobs', 'database', 'release', 'status', 'time']);
  expect(body.database).toBe('ok');
  expect(['ok', 'degraded']).toContain(body.status);
  expect(['ok', 'failing', 'unknown']).toContain(body.backgroundJobs);
  // A missing scheduler report cannot establish readiness.
  expect(body.status === 'degraded').toBe(body.backgroundJobs !== 'ok');
  const probe = await request.get('/api/health?strict=1');
  const readiness = await probe.json();
  expect(probe.status()).toBe(readiness.status === 'ok' ? 200 : 503);
  expect(Number.isNaN(Date.parse(body.time))).toBe(false);
});

test('a monitor that only sends HEAD gets the same verdict', async ({ request }) => {
  const response = await request.head('/api/health', { maxRedirects: 0 });
  expect(response.status()).toBe(200);
});

test('the detailed job report still needs the worker secret', async ({ request }) => {
  const response = await request.get('/api/internal/health/schedules', { maxRedirects: 0 });
  expect(response.status()).toBe(401);
});

test('a signed-out visitor is still sent to the login page everywhere else', async ({ request }) => {
  const response = await request.get('/api/healthz', { maxRedirects: 0 });
  // not on the public list: the middleware answers before any route does
  expect([307, 401, 404]).toContain(response.status());
  const page = await request.get('/students', { maxRedirects: 0 });
  expect(page.status()).toBe(307);
  expect(page.headers()['location']).toContain('/login');
});
