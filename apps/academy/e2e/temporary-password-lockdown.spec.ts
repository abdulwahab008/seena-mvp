import { test, expect } from '@playwright/test';
import { pageReady } from './support/ready';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { seedFreshOwner } from './fixtures/fresh-owner';

// An account on a temporary password can do exactly one thing: choose its own. The app sends every
// page to /change-password, but a page redirect is not the control: the same session used to reach
// the API routes and the database directly. Now the middleware refuses API routes too, and the
// database treats the session as belonging to no school until the password is changed.
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const TEMP_PASSWORD = 'Temp-pass-1234!';
const NEW_PASSWORD = 'Chosen-pass-5678!';

async function signedInClient(email: string, password: string) {
  const anon = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await anon.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw error ?? new Error('sign-in failed');
  const claims = JSON.parse(Buffer.from(data.session.access_token.split('.')[1]!, 'base64url').toString()) as {
    app_metadata?: { must_change_password?: boolean; tenant_id?: string };
  };
  const client = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${data.session.access_token}` } },
  });
  return { client, claims };
}

test('a principal on a temporary password reaches nothing until they choose their own', async ({ page }) => {
  const owner = await seedFreshOwner('temp-password');
  const admin = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const email = `principal-${randomUUID().slice(0, 8)}@temp-password.test`;

  const { data: campus } = await admin.from('campus').select('id').eq('tenant_id', owner.tenantId).single();
  const { data: created, error } = await admin.auth.admin.createUser({
    email,
    password: TEMP_PASSWORD,
    email_confirm: true,
    app_metadata: { must_change_password: true },
  });
  if (error || !created.user) throw error ?? new Error('user creation failed');
  const { error: appUserError } = await admin
    .from('app_user')
    .insert({ user_id: created.user.id, tenant_id: owner.tenantId, app_role: 'principal', full_name: 'Temp Principal' });
  if (appUserError) throw appUserError;
  const { error: campusError } = await admin
    .from('user_campus')
    .insert({ user_id: created.user.id, tenant_id: owner.tenantId, campus_id: campus!.id });
  if (campusError) throw campusError;

  // Straight to the database with the temporary password: the token carries the flag, and the
  // database answers as it would for someone who belongs to no school.
  const pending = await signedInClient(email, TEMP_PASSWORD);
  expect(pending.claims.app_metadata?.must_change_password).toBe(true);

  const { data: campuses } = await pending.client.from('campus').select('id');
  expect(campuses ?? []).toHaveLength(0);
  const { data: people } = await pending.client.from('app_user').select('user_id');
  expect(people ?? []).toHaveLength(0);
  const { data: classes } = await pending.client.from('class_level').select('id');
  expect(classes ?? []).toHaveLength(0);
  const sneakEmail = `sneak-${randomUUID().slice(0, 8)}@temp-password.test`;
  const { error: inviteError } = await pending.client.rpc('invite_user', {
    p_email: sneakEmail,
    p_role: 'accountant',
    p_campus_ids: [campus!.id],
  });
  expect(inviteError).not.toBeNull();
  const { count: invitations } = await admin
    .from('tenant_invitation')
    .select('id', { count: 'exact', head: true })
    .eq('email', sneakEmail);
  expect(invitations).toBe(0);

  // In the browser: every page leads to the password screen, and an API route says no outright.
  await page.goto('/login');
  await pageReady(page);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(TEMP_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/change-password$/);

  await page.goto('/students');
  await expect(page).toHaveURL(/\/change-password$/);

  const api = await page.request.get('/api/reports/exports');
  expect(api.status()).toBe(403);
  expect(((await api.json()) as { error: string }).error).toContain('Choose your own password');

  // The uptime check never used a session, so it answers the same as for anyone.
  expect((await page.request.get('/api/health')).status()).toBe(200);

  // Choosing a password lifts all of it.
  await page.getByLabel('New password', { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel('Confirm new password').fill(NEW_PASSWORD);
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  const settled = await signedInClient(email, NEW_PASSWORD);
  expect(settled.claims.app_metadata?.must_change_password).not.toBe(true);
  const { data: campusesAfter } = await settled.client.from('campus').select('id');
  expect((campusesAfter ?? []).length).toBeGreaterThan(0);

  // The token issued before the change does not come back to life: it still carries the flag.
  const { data: stale } = await pending.client.from('campus').select('id');
  expect(stale ?? []).toHaveLength(0);
});
