// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { configureWorkers } from './configure-workers.mjs';

const commit = '1'.repeat(40);
const project = 'a'.repeat(20);
const database = 'https://' + project + '.supabase.co';
const site = 'https://seena-academy.vercel.app';
const env = {
  VERCEL_ENV: 'production',
  VERCEL_GIT_COMMIT_REF: 'main',
  VERCEL_GIT_COMMIT_SHA: commit,
  NEXT_PUBLIC_SUPABASE_URL: database,
  EXPORT_WORKER_SECRET: 'mock-worker-credential',
  SUPABASE_SERVICE_ROLE_KEY: 'mock-service-key',
};
const expires = (ms = 600000) => new Date(Date.now() + ms).toISOString();
const pending = () => Response.json({ problems: [{ job: 'worker_messages' }] }, { status: 503 });

it('skips previews, different commits and invalid time windows without making requests', async () => {
  const request = vi.fn();
  for (const override of [
    { VERCEL_ENV: 'preview' },
    { VERCEL_GIT_COMMIT_REF: 'other' },
    { VERCEL_GIT_COMMIT_SHA: '0'.repeat(40) },
  ]) {
    expect(
      await configureWorkers({ ...env, ...override }, commit, expires(), project, request),
    ).toBe('skipped');
  }
  for (const expiry of ['invalid', expires(-1000), expires(7200000)]) {
    expect(await configureWorkers(env, commit, expiry, project, request)).toBe('skipped');
  }
  expect(request).not.toHaveBeenCalled();
});

it('refuses another project or missing credentials before making requests', async () => {
  const request = vi.fn();
  await expect(
    configureWorkers(env, commit, expires(), 'wrong.invalid', request),
  ).rejects.toThrow();
  for (const override of [
    { NEXT_PUBLIC_SUPABASE_URL: 'https://other.invalid' },
    { EXPORT_WORKER_SECRET: 'short' },
    { SUPABASE_SERVICE_ROLE_KEY: '' },
  ]) {
    await expect(
      configureWorkers({ ...env, ...override }, commit, expires(), project, request),
    ).rejects.toThrow();
  }
  expect(request).not.toHaveBeenCalled();
});

it('leaves Vault untouched after failed authentication or unrelated failures', async () => {
  for (const status of [401, 403, 503]) {
    const request = vi
      .fn()
      .mockResolvedValue(Response.json({ problems: [{ job: 'other' }] }, { status }));
    await expect(configureWorkers(env, commit, expires(), project, request)).rejects.toThrow();
    expect(request).toHaveBeenCalledOnce();
  }
});

it('leaves a healthy installation alone', async () => {
  const request = vi.fn().mockResolvedValue(Response.json({ healthy: true }));
  expect(await configureWorkers(env, commit, expires(), project, request)).toBe('already healthy');
  expect(request).toHaveBeenCalledOnce();
});

it('checks the live app before writing and limits each credential to its intended recipient', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(pending())
    .mockResolvedValueOnce(Response.json('stored'));
  expect(await configureWorkers(env, commit, expires(), project, request)).toBe('stored');
  expect(request).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenNthCalledWith(1, site + '/api/internal/health/schedules', {
    headers: { 'x-worker-secret': env.EXPORT_WORKER_SECRET },
    redirect: 'error',
    signal: expect.any(AbortSignal),
  });
  expect(request).toHaveBeenNthCalledWith(2, database + '/rest/v1/rpc/configure_worker_endpoint', {
    method: 'POST',
    redirect: 'error',
    signal: expect.any(AbortSignal),
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      authorization: 'Bearer ' + env.SUPABASE_SERVICE_ROLE_KEY,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ p_base_url: site, p_worker_secret: env.EXPORT_WORKER_SECRET }),
  });
});

it('requires a positive confirmation from Vault and omits error payloads', async () => {
  for (const status of [200, 403]) {
    const request = vi
      .fn()
      .mockResolvedValueOnce(pending())
      .mockResolvedValueOnce(Response.json('private error', { status }));
    await expect(configureWorkers(env, commit, expires(), project, request)).rejects.toThrow(
      /^Vault write failed$/,
    );
  }
});
