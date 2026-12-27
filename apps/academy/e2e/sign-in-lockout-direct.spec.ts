import { test, expect } from '@playwright/test';
import { pageReady } from './support/ready';
import { createClient } from '@supabase/supabase-js';
import { seedFreshOwner } from './fixtures/fresh-owner';

// Audit SEC-11. login-lockout.spec.ts proves the lockout through the app's own sign-in form. The gap
// was beside it: the browser holds the sign-in service's address and public key, so a script could
// send guesses straight there, where the app's counter never saw them. The count is now kept by the
// sign-in service itself (hook_password_verification_attempt), so those guesses lock the account too.
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

test('wrong passwords sent straight to the sign-in service lock the account, even against the right password', async ({ page }) => {
  const owner = await seedFreshOwner('direct-lockout');
  const direct = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });

  for (let i = 0; i < 10; i++) {
    const { error } = await direct.auth.signInWithPassword({ email: owner.email, password: `guess-${i}-not-it` });
    expect(error?.code).toBe('invalid_credentials');
  }

  // The eleventh call has the right password. It is refused, and no session is issued.
  const { data, error } = await direct.auth.signInWithPassword({ email: owner.email, password: owner.password });
  expect(data.session).toBeNull();
  expect(error?.message).toContain('Too many failed attempts');

  // Each guess is in the ledger once, written by the sign-in service.
  const admin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const { data: attempts } = await admin.from('login_attempt').select('succeeded, source').eq('identifier', owner.email);
  expect(attempts).toHaveLength(10);
  expect(attempts!.every((a) => a.source === 'auth' && a.succeeded === false)).toBe(true);

  // The app's own form says the same thing.
  await page.goto('/login');
  await pageReady(page);
  await page.getByLabel('Email').fill(owner.email);
  await page.getByLabel('Password').fill(owner.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Too many failed attempts. Try again in 15 minutes.')).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});
