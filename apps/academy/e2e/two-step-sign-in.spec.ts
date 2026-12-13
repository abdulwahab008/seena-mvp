import { test, expect, type Page } from '@playwright/test';
import { pageReady } from './support/ready';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { seedFreshOwner } from './fixtures/fresh-owner';
import { totp, wrongCode } from './fixtures/totp';

// Two-step sign-in (audit AUTH-06): a code from an authenticator app after the password. The page
// redirect is the convenience; the control is that a session which has given only its password is
// answered by the database as a stranger, and by the API routes with a refusal.
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const STAFF_PASSWORD = 'Staff-pass-2468!';

const serviceClient = () => createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/login');
  await pageReady(page);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/** What someone holding only the password gets, straight from the sign-in service. */
async function passwordOnlySession(email: string, password: string) {
  const anon = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await anon.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw error ?? new Error('sign-in failed');
  const claims = JSON.parse(Buffer.from(data.session.access_token.split('.')[1]!, 'base64url').toString()) as {
    aal?: string;
    two_step_pending?: boolean;
    tenant_id?: string;
  };
  const client = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${data.session.access_token}` } },
  });
  return { client, claims };
}

async function addStaff(tenantId: string, role: 'accountant' | 'principal', fullName: string) {
  const admin = serviceClient();
  const email = `${role}-${randomUUID().slice(0, 8)}@two-step.test`;
  const { data: campus } = await admin.from('campus').select('id').eq('tenant_id', tenantId).single();
  const { data: created, error } = await admin.auth.admin.createUser({ email, password: STAFF_PASSWORD, email_confirm: true });
  if (error || !created.user) throw error ?? new Error('user creation failed');
  const { error: appUserError } = await admin
    .from('app_user')
    .insert({ user_id: created.user.id, tenant_id: tenantId, app_role: role, full_name: fullName });
  if (appUserError) throw appUserError;
  const { error: campusError } = await admin.from('user_campus').insert({ user_id: created.user.id, tenant_id: tenantId, campus_id: campus!.id });
  if (campusError) throw campusError;
  return { email, userId: created.user.id };
}

/** Starts the set-up on whichever screen shows it and finishes it with a real code. Returns the secret, as the phone would keep it. */
async function setUpAuthenticator(page: Page): Promise<string> {
  await page.getByTestId('two-step-start').click();
  const setup = page.getByTestId('two-step-setup');
  await expect(setup.getByRole('img', { name: 'QR code to scan with your authenticator app' })).toBeVisible();
  const secret = (await setup.getByTestId('two-step-secret').innerText()).trim();
  expect(secret).toMatch(/^[A-Z2-7]{16,}$/);

  // A wrong code first: nothing is turned on by a guess.
  await setup.getByLabel('6-digit code').fill(wrongCode(secret));
  await setup.getByRole('button', { name: 'Turn on two-step sign-in' }).click();
  await expect(page.getByTestId('two-step-setup-error')).toContainText('That code did not match');

  await setup.getByLabel('6-digit code').fill(totp(secret));
  await setup.getByRole('button', { name: 'Turn on two-step sign-in' }).click();
  return secret;
}

test('an owner turns on two-step sign-in; after that the password alone opens nothing', async ({ page }) => {
  const owner = await seedFreshOwner('two-step');

  // Before: one step, and the session reads the school.
  const before = await passwordOnlySession(owner.email, owner.password);
  expect(before.claims.two_step_pending).toBeUndefined();
  expect((await before.client.from('campus').select('id')).data ?? []).not.toHaveLength(0);

  await signIn(page, owner.email, owner.password);
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto('/account');
  const card = page.getByTestId('two-step-card');
  await expect(card.getByTestId('two-step-state')).toHaveText('Off');
  const secret = await setUpAuthenticator(page);
  await expect(card.getByTestId('two-step-state')).toHaveText('On');

  // A new browser with the right password stops at the code screen, whatever address is asked for.
  await page.context().clearCookies();
  await signIn(page, owner.email, owner.password);
  await expect(page).toHaveURL(/\/login\/two-step/);
  await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible();
  await page.goto('/students');
  await expect(page).toHaveURL(/\/login\/two-step\?redirectTo=%2Fstudents$/);
  const api = await page.request.get('/api/reports/teacher-workload');
  expect(api.status()).toBe(403);
  expect(await api.json()).toEqual({ error: 'Finish signing in first: type the code from your authenticator app.' });

  // The same password sent straight to the sign-in service: a token is issued, marked as unfinished,
  // and the database answers it as it would someone who belongs to no school.
  const stolen = await passwordOnlySession(owner.email, owner.password);
  expect(stolen.claims.aal).toBe('aal1');
  expect(stolen.claims.two_step_pending).toBe(true);
  expect((await stolen.client.from('campus').select('id')).data ?? []).toHaveLength(0);
  expect((await stolen.client.from('app_user').select('user_id')).data ?? []).toHaveLength(0);
  expect((await stolen.client.rpc('set_two_step_required', { p_required: false })).error).not.toBeNull();

  // A wrong code is refused; the right one finishes the sign-in and lands where the person was going.
  const form = page.getByTestId('two-step-form');
  await form.getByLabel('6-digit code').fill(wrongCode(secret));
  await form.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByTestId('two-step-error')).toContainText('That code did not match');
  await form.getByLabel('6-digit code').fill(totp(secret));
  await form.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/students$/);

  // Turning it off again asks for a code, so an unattended screen cannot do it.
  await page.goto('/account');
  await card.getByTestId('two-step-turn-off').click();
  await card.getByLabel('Type a code from your app to turn it off').fill(totp(secret));
  await card.getByRole('button', { name: 'Turn off two-step sign-in' }).click();
  await expect(card.getByTestId('two-step-state')).toHaveText('Off');
  const after = await passwordOnlySession(owner.email, owner.password);
  expect(after.claims.two_step_pending).toBeUndefined();
});

test('when the school requires it, an accountant sets it up before anything opens, and the owner can reset it', async ({ browser }) => {
  const owner = await seedFreshOwner('two-step-rule');
  const accountant = await addStaff(owner.tenantId, 'accountant', 'Sana Accounts');
  const admin = serviceClient();

  const ownerPage = await (await browser.newContext()).newPage();
  await signIn(ownerPage, owner.email, owner.password);
  await expect(ownerPage).toHaveURL(/\/dashboard$/);
  await ownerPage.goto('/users');
  const rule = ownerPage.getByTestId('two-step-rule');
  await expect(rule.getByTestId('two-step-rule-state')).toHaveText('Optional');
  ownerPage.on('dialog', (dialog) => void dialog.accept());
  await rule.getByTestId('two-step-rule-toggle').click();
  await expect(rule.getByTestId('two-step-rule-state')).toHaveText('Required');

  // The accountant's password now gets a token that opens nothing...
  const pending = await passwordOnlySession(accountant.email, STAFF_PASSWORD);
  expect(pending.claims.two_step_pending).toBe(true);
  expect((await pending.client.from('campus').select('id')).data ?? []).toHaveLength(0);

  // ...and in the browser, only the set-up screen.
  const staffPage = await (await browser.newContext()).newPage();
  await signIn(staffPage, accountant.email, STAFF_PASSWORD);
  await expect(staffPage).toHaveURL(/\/login\/two-step\/setup/);
  await staffPage.goto('/fees');
  await expect(staffPage).toHaveURL(/\/login\/two-step\/setup\?redirectTo=%2Ffees$/);
  await setUpAuthenticator(staffPage);
  await expect(staffPage).toHaveURL(/\/fees$/);

  // Required means it cannot be switched off from the Profile page.
  await staffPage.goto('/account');
  const card = staffPage.getByTestId('two-step-card');
  await expect(card.getByTestId('two-step-state')).toHaveText('On');
  await expect(card).toContainText('Your school requires it for your role.');
  await expect(card.getByTestId('two-step-turn-off')).toHaveCount(0);

  // The owner sees who has it on, and can reset it for someone who lost their phone.
  await ownerPage.reload();
  const row = ownerPage.getByTestId(`account-${accountant.email}`);
  await expect(row.getByTestId('account-two-step')).toBeVisible();
  await row.getByTestId('reset-two-step').click();
  await expect(row.getByTestId('account-two-step')).toHaveCount(0);

  const { data: factors } = await admin.auth.admin.mfa.listFactors({ userId: accountant.userId });
  expect(factors?.factors ?? []).toHaveLength(0);
  const { count: audited } = await admin
    .from('audit_log')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', owner.tenantId)
    .eq('table_name', 'app_user')
    .eq('row_id', accountant.userId)
    .contains('after', { two_step_reset: true });
  expect(audited).toBe(1);

  // After the reset the rule still stands: the next sign-in must set it up again.
  const again = await passwordOnlySession(accountant.email, STAFF_PASSWORD);
  expect(again.claims.two_step_pending).toBe(true);
});

test('a teacher is not covered by the rule and cannot change it', async ({ page }) => {
  const owner = await seedFreshOwner('two-step-teacher');
  const admin = serviceClient();
  await admin.from('tenant_setting').upsert({ tenant_id: owner.tenantId, key: 'security.two_step_required', value: true });

  const email = `teacher-${randomUUID().slice(0, 8)}@two-step.test`;
  const { data: created, error } = await admin.auth.admin.createUser({ email, password: STAFF_PASSWORD, email_confirm: true });
  if (error || !created.user) throw error ?? new Error('user creation failed');
  const { data: campus } = await admin.from('campus').select('id').eq('tenant_id', owner.tenantId).single();
  await admin.from('app_user').insert({ user_id: created.user.id, tenant_id: owner.tenantId, app_role: 'class_teacher', full_name: 'Bilal Teacher' });
  await admin.from('user_campus').insert({ user_id: created.user.id, tenant_id: owner.tenantId, campus_id: campus!.id });

  const session = await passwordOnlySession(email, STAFF_PASSWORD);
  expect(session.claims.two_step_pending).toBeUndefined();
  expect((await session.client.rpc('set_two_step_required', { p_required: false })).error).not.toBeNull();

  await signIn(page, email, STAFF_PASSWORD);
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto('/account');
  // Optional for a teacher: the card offers it, and nothing forces it.
  await expect(page.getByTestId('two-step-card').getByTestId('two-step-state')).toHaveText('Off');
  await expect(page.getByTestId('two-step-card')).not.toContainText('Your school requires it');
});
