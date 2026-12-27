import { afterEach, beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://localhost:54321');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'local-anon');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'local-service');
  vi.stubEnv('RESEND_API_KEY', '');
  vi.stubEnv('EMAIL_FROM', '   ');
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', '');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

it('allows sign-in configuration with blank optional email and site settings', async () => {
  const { env } = await import('./env');
  expect(env().RESEND_API_KEY).toBeUndefined();
  expect(env().EMAIL_FROM).toBeUndefined();
  expect(env().NEXT_PUBLIC_SITE_URL).toBeUndefined();
});

it('still rejects missing database settings and malformed non-empty URLs', async () => {
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'bad url');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
  const { env } = await import('./env');
  expect(env).toThrow(/SUPABASE_SERVICE_ROLE_KEY/);
  expect(env).toThrow(/NEXT_PUBLIC_SITE_URL/);
});
