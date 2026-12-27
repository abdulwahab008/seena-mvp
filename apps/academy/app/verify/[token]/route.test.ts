// @vitest-environment node
import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
import { GET } from './route';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/server', () => ({ supabaseServiceRole: () => ({ rpc }) }));

it('distinguishes an unavailable verifier from a missing certificate, without disclosing details', async () => {
  const token = 'example-token-for-qa';
  const request = new NextRequest('http://localhost/verify/' + token);
  const params = Promise.resolve({ token });
  rpc.mockResolvedValueOnce({ error: { message: 'database details' }, data: null });
  const response = await GET(request, { params });
  expect(response.status).toBe(503);
  expect(response.headers.get('retry-after')).toBe('60');
  const page = await response.text();
  expect(page).toContain('Verification is temporarily unavailable');
  expect(page).not.toContain('No certificate found');
  expect(page).not.toContain('database details');
  expect(page).not.toContain(token);
  expect(rpc).toHaveBeenCalledTimes(1);
});

it('also gives a generic 503 if the database request throws', async () => {
  rpc.mockRejectedValueOnce(new Error('Connection failed'));
  const request = new NextRequest('http://localhost/verify/code', { headers: { accept: 'application/json' } });
  const response = await GET(request, { params: Promise.resolve({ token: 'code' }) });
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ state: 'unavailable' });
});
