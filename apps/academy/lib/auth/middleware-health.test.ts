// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { middleware } from '@/middleware';
import { GET } from '@/app/api/health/route';

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', undefined);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', undefined);
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it('lets the public probe report a database outage even before Supabase is configured', async () => {
  const request = new NextRequest('https://preview.example/api/health?strict=1');
  const gate = await middleware(request);
  expect(gate.headers.get('x-middleware-next')).toBe('1');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const response = await GET(request);
  expect(response.status).toBe(503);
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(await response.json()).toEqual({
    status: 'down',
    database: 'down',
    backgroundJobs: 'unknown',
    release: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null,
    time: expect.any(String),
  });
});

it('allows a HEAD probe with a missing key but keeps other methods blocked', async () => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
  const url = 'https://preview.example/api/health';
  const head = await middleware(new NextRequest(url, { method: 'HEAD' }));
  expect(head.headers.get('x-middleware-next')).toBe('1');
  const post = await middleware(new NextRequest(url, { method: 'POST' }));
  expect(post.status).toBe(503);
  expect(post.headers.has('x-middleware-next')).toBe(false);
});

it.each(['/students', '/login', '/api/healthz', '/api/internal/health/schedules'])(
  'keeps %s unavailable when the auth client cannot be configured',
  async (path) => {
    const response = await middleware(new NextRequest('https://preview.example' + path));
    expect(response.status).toBe(503);
    expect(response.headers.has('x-middleware-next')).toBe(false);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.text()).not.toMatch(/supabase|api.key|environment/i);
  },
);
