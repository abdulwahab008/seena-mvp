import { test, expect } from '@playwright/test';
import { pageReady, showFullMenu } from './support/ready';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

async function seedOwner() {
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const runId = randomUUID().slice(0, 8);
  const email = `owner-${runId}@onboarding-e2e.test`;
  const password = 'e2e-test-password-123!';

  const { data: tenantId, error: e1 } = await admin.rpc('provision_tenant', {
    p_slug: `onboarding-e2e-${runId}`,
    p_legal_name: `Onboarding E2E School ${runId}`,
    p_owner_email: email,
  });
  if (e1) throw e1;
  const { data: created, error: e2 } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (e2 || !created.user) throw e2 ?? new Error('user creation failed');
  const { error: e3 } = await admin
    .from('app_user')
    .insert({ user_id: created.user.id, tenant_id: tenantId as string, app_role: 'owner', full_name: 'E2E Owner' });
  if (e3) throw e3;

  return { email, password, tenantId: tenantId as string };
}

async function signIn(page: import('@playwright/test').Page, email: string, password: string) {
  await page.goto('/login');
  await pageReady(page);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

test('a new school is led through setup in order, with Setup first in the menu, and login is not gated on it', async ({ page }) => {
  const { email, password } = await seedOwner();

  // FR-A03's own Notes: login must never be gated on onboarding — a fresh
  // owner lands on the normal dashboard, not forced into the wizard.
  await signIn(page, email, password);
  await expect(page.getByTestId('dashboard-setup-card')).toContainText('Next: Check your school name and address');

  const menu = page.getByRole('navigation', { name: 'Main' }).first();
  await expect(menu.getByRole('link').first()).toHaveText('Setup');
  // An owner has no staff record, so their menu has no My Work.
  await expect(menu.getByRole('link', { name: 'My Work' })).toHaveCount(0);

  await menu.getByRole('link', { name: 'Setup', exact: true }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
  await expect(page.getByTestId('setup-progress')).toHaveText('0 of 14 steps done');
  const next = page.getByTestId('setup-next');
  await expect(next).toContainText('Check your school name and address');

  await page.getByTestId('setup-confirm-school').click();
  await expect(next).toContainText('Check the school year dates');
  await page.getByTestId('setup-confirm-year').click();
  await expect(next).toContainText('Add your classes and sections');
  await expect(page.getByTestId('setup-progress')).toHaveText('2 of 14 steps done');

  // Picking a ready-made set of classes ticks the step and moves on.
  await page.getByTestId('onboarding-apply-preset').click();
  await expect(page.getByText('Classes added, each with section A.')).toBeVisible();
  await expect(page.getByTestId('setup-step-classes')).toHaveAttribute('data-done', 'true');
  await expect(next).toContainText('Set the school timings');
  await page.reload();
  await expect(page.getByTestId('setup-progress')).toHaveText('3 of 14 steps done');
});

test('once setup is finished, Setup moves to the bottom of the menu', async ({ page }) => {
  const { email, password, tenantId } = await seedOwner();
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  await admin.from('tenant').update({ setup_finished_at: new Date().toISOString() }).eq('id', tenantId);

  await signIn(page, email, password);
  await expect(page.getByTestId('dashboard-setup-card')).toHaveCount(0);
  const links = page.getByRole('navigation', { name: 'Main' }).first().getByRole('link');
  await expect(links.first()).toHaveText('Home');
  await expect(links.last()).toHaveText('Settings');
  await showFullMenu(page);
  await expect(links.first()).toHaveText('Dashboard');
  await expect(links.last()).toHaveText('Setup');
});

test('Fee structure asks for fee types first, and opens once one exists', async ({ page }) => {
  const { email, password } = await seedOwner();
  await signIn(page, email, password);

  await page.goto('/fees/structure');
  await expect(page.getByText('First add what you charge for, like tuition and admission.')).toBeVisible();

  await page.getByRole('link', { name: 'Add fee types' }).click();
  await expect(page).toHaveURL(/\/fees\/heads$/);
  await page.getByLabel('Code').fill('TUITION');
  await page.getByLabel('Name (English)').fill('Tuition Fee');
  await page.getByLabel('Name (Urdu)').fill('فیس تعلیم');
  await page.getByRole('button', { name: 'Add fee type' }).click();
  await expect(page.getByText('Tuition Fee added.')).toBeVisible();

  await page.goto('/fees/structure');
  await expect(page.getByText('First add what you charge for, like tuition and admission.')).not.toBeVisible();
});
