import { test, expect, type Page } from '@playwright/test';
import { pageReady, showFullMenu } from './support/ready';
import { randomUUID } from 'node:crypto';
import { seedFeesTenant, SEED_PASSWORD } from './support/fees-seed';
import { PORTAL_PAGES } from '../lib/portal/pages';

// Audit finding HR-06 (ARCH-05): a module that is switched off is off.
//
// Switching Transport off used to hide its menu entries and nothing else: every transport screen
// still opened by its address, and a parent could still open Transport in the portal and file a
// request. Now the pages are closed for staff and parents alike, the portal stops offering the
// tile, and everything is back when the module is switched on.

async function signIn(page: Page, email: string, landing: RegExp) {
  await page.goto('/login');
  await pageReady(page);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(SEED_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(landing);
}

type Db = Awaited<ReturnType<typeof seedFeesTenant>>['db'];

/** What the platform team's switch does (app/platform/schools/[tenantId]/modules). */
async function setModule(db: Db, tenant: string, code: string, enabled: boolean) {
  const { error } = await db.from('tenant_feature_override').upsert({ tenant_id: tenant, feature_code: code, enabled });
  if (error) throw error;
}

test('with Transport switched off its pages are closed to staff and parents, and come back when it is switched on', async ({ browser }) => {
  const { db, tenant, email, challans } = await seedFeesTenant(1, 'module-off-e2e');
  const { data: enrolment } = await db.from('enrolment').select('student_id').eq('id', challans[0]!.enrolment_id).single();

  // A parent of the one student, built the way activation builds one.
  const parentEmail = `parent-${randomUUID().slice(0, 8)}@module-off-e2e.test`;
  const { data: parentUser } = await db.auth.admin.createUser({ email: parentEmail, password: SEED_PASSWORD, email_confirm: true });
  const { data: guardian } = await db
    .from('guardian')
    .insert({ tenant_id: tenant, name_en: 'Bus Parent', phone_e164: `+92300${Math.floor(1000000 + Math.random() * 8999999)}`, auth_user_id: parentUser.user!.id })
    .select('id')
    .single();
  await db.from('student_guardian').insert({ tenant_id: tenant, student_id: enrolment!.student_id, guardian_id: guardian!.id, relationship: 'father', is_primary: true, receives_billing: true });

  const staff = await (await browser.newContext()).newPage();
  const parent = await (await browser.newContext({ viewport: { width: 360, height: 780 } })).newPage();
  await signIn(staff, email, /\/dashboard$/);
  await signIn(parent, parentEmail, /\/portal\/home$/);

  // 1. Switched on (the default): the pages open and the portal offers Transport.
  await staff.goto('/transport/routes');
  await expect(staff.getByTestId('module-off-screen')).toHaveCount(0);
  await expect(staff.getByRole('heading', { name: /Routes/ }).first()).toBeVisible();
  await expect(parent.getByTestId('home-tile')).toHaveCount(PORTAL_PAGES.length);
  await expect(parent.getByTestId('home-tile').filter({ hasText: 'Transport' })).toHaveCount(1);

  // 2. The platform team switches Transport off for this school.
  await setModule(db, tenant, 'module.transport', false);

  // Staff: every transport address shows the same plain screen instead of the page.
  for (const address of ['/transport/routes', '/transport/fleet', '/transport/allocations', '/transport/live']) {
    await staff.goto(address);
    await expect(staff.getByTestId('module-off-screen')).toBeVisible();
    await expect(staff.getByRole('heading', { name: 'Transport is switched off' })).toBeVisible();
  }
  // It says what happened to the records and offers a way out.
  await expect(staff.getByTestId('module-off-screen')).toContainText('Nothing has been deleted');
  await staff.getByRole('link', { name: 'Back to the dashboard' }).click();
  await expect(staff).toHaveURL(/\/dashboard$/);
  // The menu no longer offers Transport, and the other modules are untouched.
  await showFullMenu(staff);
  await expect(staff.getByRole('navigation', { name: 'Main' }).getByText('Routes & Fares')).toHaveCount(0);
  await staff.goto('/homework');
  await expect(staff.getByTestId('module-off-screen')).toHaveCount(0);
  await staff.goto('/expenses/vouchers');
  await expect(staff.getByTestId('module-off-screen')).toHaveCount(0);

  // The parent: no Transport tile or menu link, and the address shows the screen in their words.
  await parent.goto('/portal/home');
  await expect(parent.getByTestId('home-tile')).toHaveCount(PORTAL_PAGES.length - 1);
  await expect(parent.getByTestId('home-tile').filter({ hasText: 'Transport' })).toHaveCount(0);
  await expect(parent.getByTestId('home-tile').filter({ hasText: 'Homework' })).toHaveCount(1);
  await parent.goto('/portal/transport');
  await expect(parent.getByTestId('module-off-screen')).toBeVisible();
  await expect(parent.getByTestId('module-off-screen')).toContainText('ask the school office');
  await expect(parent.getByTestId('module-off-screen')).not.toContainText('support');
  await parent.getByRole('link', { name: 'Back to the portal' }).click();
  await expect(parent).toHaveURL(/\/portal\/home$/);

  // 3. Switched on again: everything is back, with no new sign-in.
  await setModule(db, tenant, 'module.transport', true);
  await staff.goto('/transport/routes');
  await expect(staff.getByTestId('module-off-screen')).toHaveCount(0);
  await expect(staff.getByRole('heading', { name: /Routes/ }).first()).toBeVisible();
  await parent.goto('/portal/home');
  await expect(parent.getByTestId('home-tile').filter({ hasText: 'Transport' })).toHaveCount(1);
  await parent.goto('/portal/transport');
  await expect(parent.getByTestId('module-off-screen')).toHaveCount(0);
});

test('with Homework switched off the parent and staff homework pages are closed, and Expenses closes its own', async ({ browser }) => {
  const { db, tenant, email } = await seedFeesTenant(1, 'module-off2-e2e');
  const staff = await (await browser.newContext()).newPage();
  await signIn(staff, email, /\/dashboard$/);

  await setModule(db, tenant, 'module.homework', false);
  await setModule(db, tenant, 'module.expenses', false);

  await staff.goto('/homework');
  await expect(staff.getByRole('heading', { name: 'Homework is switched off' })).toBeVisible();
  for (const address of ['/expenses/vouchers', '/expenses/petty-cash', '/expenses/chart']) {
    await staff.goto(address);
    await expect(staff.getByRole('heading', { name: 'Expenses is switched off' })).toBeVisible();
  }
  // Transport is still on for this school.
  await staff.goto('/transport/routes');
  await expect(staff.getByTestId('module-off-screen')).toHaveCount(0);
});
