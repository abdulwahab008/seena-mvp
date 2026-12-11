import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';

// Audit fixes ARCH-03, ARCH-04, UX-01 and UX-05: the app says "working", "not found", "not allowed"
// and "not set up yet" in words, instead of a dead click, a bare 404, or an empty page.

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const PASSWORD = 'e2e-test-password-123!';

async function seedSchool() {
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const runId = randomUUID().slice(0, 8);
  const { data: tenantId, error } = await admin.rpc('provision_tenant', {
    p_slug: `status-screens-e2e-${runId}`,
    p_legal_name: `Status Screens E2E School ${runId}`,
    p_owner_email: `owner-${runId}@status-screens-e2e.test`,
  });
  if (error) throw error;
  const { data: campus } = await admin.from('campus').select('id').eq('tenant_id', tenantId as string).single();
  // The register is refused on a weekly off day, so this school works all seven: the test passes whatever day it runs.
  await admin.from('campus').update({ working_days: [1, 2, 3, 4, 5, 6, 7] }).eq('id', campus!.id);

  const makeUser = async (role: string) => {
    const email = `${role}-${runId}@status-screens-e2e.test`;
    const { data: created, error: e1 } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
    if (e1 || !created.user) throw e1 ?? new Error('user creation failed');
    const { error: e2 } = await admin
      .from('app_user')
      .insert({ user_id: created.user.id, tenant_id: tenantId as string, app_role: role, full_name: `E2E ${role}` });
    if (e2) throw e2;
    const { error: e3 } = await admin
      .from('user_campus')
      .insert({ user_id: created.user.id, tenant_id: tenantId as string, campus_id: campus!.id });
    if (e3) throw e3;
    return email;
  };

  return { owner: await makeUser('owner'), teacher: await makeUser('class_teacher'), accountant: await makeUser('accountant') };
}

async function signIn(page: Page, email: string) {
  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

test('a class teacher who types a payroll or user-admin address is told they have no access', async ({ page }) => {
  const { teacher } = await seedSchool();
  await signIn(page, teacher);

  // The audit's example: this page used to open, Generate button and all, with no data in it.
  await page.goto('/payroll/runs');
  await expect(page.getByTestId('no-access-screen')).toBeVisible();
  await expect(page.getByTestId('no-access-screen')).toContainText("You don't have access to this page");
  await expect(page.getByTestId('no-access-screen')).toContainText('Payroll is not part of your role');
  await expect(page.getByRole('button', { name: /generate/i })).toHaveCount(0);

  for (const path of [
    '/payroll/loans',
    '/accounts',
    '/expenses/vouchers',
    '/users',
    '/roles',
    '/audit-export',
    '/onboarding',
    // The second pass: the school's own set-up pages.
    '/branding',
    '/sessions',
    '/consent',
    '/settings/data-export',
    '/settings/retention',
  ]) {
    await page.goto(path);
    await expect(page.getByTestId('no-access-screen'), path).toBeVisible();
  }

  // The way out works, and the teacher's own pages are untouched.
  await page.getByRole('link', { name: 'Back to the dashboard' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto('/homework');
  await expect(page.getByTestId('no-access-screen')).toHaveCount(0);
  // Campuses stays open to every member of staff: it is where a teacher sees the campus they were given.
  await page.goto('/campuses');
  await expect(page.getByTestId('no-access-screen')).toHaveCount(0);
  await expect(page.getByTestId('campus-card-MAIN')).toBeVisible();
});

test('the people those areas belong to still open them', async ({ page, browser }) => {
  const { owner, accountant } = await seedSchool();
  await signIn(page, owner);
  for (const path of [
    '/payroll/runs',
    '/accounts',
    '/expenses/vouchers',
    '/users',
    '/roles',
    '/campuses',
    '/audit-export',
    '/onboarding',
    '/branding',
    '/sessions',
    '/consent',
    '/settings/data-export',
    '/settings/retention',
    '/settings/student-lists',
  ]) {
    await page.goto(path);
    await expect(page.locator('main h1').first(), path).toBeVisible();
    await expect(page.getByTestId('no-access-screen'), path).toHaveCount(0);
    await expect(page.getByTestId('error-screen'), path).toHaveCount(0);
  }

  const context = await browser.newContext();
  const accountantPage = await context.newPage();
  await signIn(accountantPage, accountant);
  await accountantPage.goto('/payroll/runs');
  await expect(accountantPage.getByTestId('no-access-screen')).toHaveCount(0);
  await accountantPage.goto('/users');
  await expect(accountantPage.getByTestId('no-access-screen')).toBeVisible();
  await context.close();
});

test('an address with nothing behind it shows a plain "not found" page with a way back', async ({ page }) => {
  const { owner } = await seedSchool();
  await signIn(page, owner);

  // A record that does not exist, inside the staff app: still a real 404, now with words and a link.
  const missing = await page.goto('/students/00000000-0000-0000-0000-000000000000');
  expect(missing?.status()).toBe(404);
  await expect(page.getByTestId('not-found-screen')).toBeVisible();
  await expect(page.getByTestId('not-found-screen')).toContainText('Page not found');
  // The staff menu is still there, so the user is not stranded.
  await expect(page.getByTestId('global-search-trigger')).toBeVisible();
  await page.getByRole('link', { name: 'Back to the dashboard' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  // An address that matches no page at all.
  const nowhere = await page.goto('/this-page-was-never-built');
  expect(nowhere?.status()).toBe(404);
  await expect(page.getByTestId('not-found-screen')).toBeVisible();
  await page.getByRole('link', { name: 'Go to the home page' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
});

test('a slow page shows a progress bar instead of looking like a dead click', async ({ page }) => {
  const { owner } = await seedSchool();
  await signIn(page, owner);
  await page.waitForLoadState('networkidle');

  // Hold back the next page's data for a moment, as a slow connection would.
  await page.route('**/students**', async (route) => {
    if (route.request().headers()['rsc']) await new Promise((resolve) => setTimeout(resolve, 1200));
    await route.continue();
  });
  await page.goto('/dashboard');
  await page.waitForLoadState('networkidle');
  // A link inside the app, so the navigation is the app's own and not a full page load.
  await page.locator('main a[href="/students"]').first().click();
  await expect(page.getByTestId('navigation-progress')).toBeVisible();
  await expect(page).toHaveURL(/\/students$/);
  await expect(page.getByTestId('navigation-progress')).toHaveCount(0);
});

test('set-up gaps say where to fix them and who can', async ({ page, browser }) => {
  const { owner, teacher, accountant } = await seedSchool();

  // A teacher who has not been made class teacher of any section.
  await signIn(page, teacher);
  await page.goto('/attendance/register');
  const noClass = page.getByTestId('register-no-section-assigned');
  await expect(noClass).toContainText('No class is assigned to you');
  await expect(noClass).toContainText('Classes & Sections');

  // An accountant at a school with no cash counter yet: told who can add one and where.
  const accountantContext = await browser.newContext();
  const accountantPage = await accountantContext.newPage();
  await signIn(accountantPage, accountant);
  await accountantPage.goto('/fees/counter');
  const blocked = accountantPage.getByTestId('no-counter-setup');
  await expect(blocked).toContainText('No cash counter is set up yet');
  await expect(blocked).toContainText('Only the Owner or the Principal can add one');
  await accountantContext.close();

  // The owner gets a link straight to the form.
  const ownerContext = await browser.newContext();
  const ownerPage = await ownerContext.newPage();
  await signIn(ownerPage, owner);
  await ownerPage.goto('/fees/counter');
  await ownerPage.getByTestId('go-to-cash-counters').click();
  await expect(ownerPage).toHaveURL(/#cash-counters$/);
  await expect(ownerPage.getByTestId('create-counter-form')).toBeInViewport();
  // …and an owner with no sections is sent to where sections are added.
  await ownerPage.goto('/attendance/register');
  await ownerPage.getByTestId('register-no-sections').getByRole('link', { name: 'Add classes and sections' }).click();
  await expect(ownerPage).toHaveURL(/\/academic-setup\/classes-sections$/);
  await ownerContext.close();
});
