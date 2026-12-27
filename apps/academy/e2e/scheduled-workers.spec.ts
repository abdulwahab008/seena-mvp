import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

// vercel.json schedules these with a GET carrying the cron secret; anything else is refused.
const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')) as { crons: { path: string }[] };
const PATHS = vercel.crons.map(({ path }) => path);

test('every scheduled worker runs for the cron secret and refuses anyone else', async ({ request }) => {
  const auth = { authorization: `Bearer ${process.env.CRON_SECRET}` };
  for (const path of PATHS) {
    expect((await request.get(path)).status(), `${path} without a secret`).toBe(401);
    expect((await request.get(path, { headers: { authorization: 'Bearer wrong-secret-0123456789' } })).status(), `${path} with a wrong secret`).toBe(401);
    expect((await request.get(path, { headers: auth })).status(), `${path} with the cron secret`).toBe(200);
  }
});
