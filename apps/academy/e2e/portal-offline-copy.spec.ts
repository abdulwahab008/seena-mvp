import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { seedFeesTenant, SEED_PASSWORD } from './support/fees-seed';

// Audit findings FE-03 and UX-11: a parent on a weak connection.
//
// The portal's pages can be kept on the parent's own phone, if they choose, and opened again
// without a connection, with a line saying it is the kept copy. Nothing is kept until they tick
// the box; signing out deletes what was kept; another parent signing in on the same phone does not
// inherit the choice.

const PHONE = { width: 360, height: 780 };
const PAGES = 'portal-pages-v1';

async function signIn(page: Page, email: string) {
  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(SEED_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(/\/portal\/home$/);
}

/** A parent account linked to the given student, built the way activation builds one. */
async function parentOf(db: Awaited<ReturnType<typeof seedFeesTenant>>['db'], tenant: string, studentId: string, label: string) {
  const email = `parent-${randomUUID().slice(0, 8)}@${label}.test`;
  const { data: user } = await db.auth.admin.createUser({ email, password: SEED_PASSWORD, email_confirm: true });
  const { data: guardian } = await db
    .from('guardian')
    .insert({ tenant_id: tenant, name_en: 'Offline Parent', phone_e164: `+92300${Math.floor(1000000 + Math.random() * 8999999)}`, auth_user_id: user.user!.id })
    .select('id')
    .single();
  await db.from('student_guardian').insert({ tenant_id: tenant, student_id: studentId, guardian_id: guardian!.id, relationship: 'mother', is_primary: false, receives_billing: true });
  return email;
}

/** The portal addresses kept on this phone (without creating the store by looking). */
const keptPages = (page: Page) =>
  page.evaluate(async (name) => {
    if (!(await caches.has(name))) return [];
    const store = await caches.open(name);
    return (await store.keys()).map((r) => new URL(r.url).pathname);
  }, PAGES);

const savedStores = (page: Page) => page.evaluate(() => caches.keys());
const workers = (page: Page) => page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length);

test('a parent keeps portal pages on the phone, opens them without a connection, and signing out deletes them', async ({ browser }) => {
  test.setTimeout(180000);
  const { db, tenant, challans } = await seedFeesTenant(1, 'offline-e2e');
  const challan = challans[0]!;
  const { data: enrolment } = await db.from('enrolment').select('student_id').eq('id', challan.enrolment_id).single();
  const first = await parentOf(db, tenant, enrolment!.student_id as string, 'offline-e2e');
  const second = await parentOf(db, tenant, enrolment!.student_id as string, 'offline-e2e');

  const phone = await browser.newContext({ viewport: PHONE });
  const page = await phone.newPage();

  // 1. Off at first: no worker, nothing kept.
  await signIn(page, first);
  const toggle = page.getByTestId('offline-copy-toggle');
  await expect(toggle).not.toBeChecked();
  expect(await workers(page)).toBe(0);
  expect(await savedStores(page)).toEqual([]);

  // 2. Ticking the box keeps this page, and each page opened after it, including one reached by a link.
  await toggle.check();
  await expect(toggle).toBeChecked();
  await expect.poll(() => keptPages(page), { timeout: 20000 }).toContain('/portal/home');
  await page.getByTestId('portal-nav').getByRole('link', { name: 'Fees', exact: true }).click();
  await expect(page.getByTestId(`challan-card-${challan.challan_no}`)).toBeVisible();
  await expect.poll(() => keptPages(page), { timeout: 20000 }).toContain('/portal/fees');

  // 3. Without a connection the kept page opens, with a line saying it is the kept copy.
  await phone.setOffline(true);
  await page.goto('/portal/fees');
  await expect(page.getByTestId(`challan-card-${challan.challan_no}`)).toBeVisible();
  await expect(page.getByTestId('offline-notice')).toBeVisible();
  // A page never opened says so plainly, in both languages.
  await page.goto('/portal/calendar');
  await expect(page.getByRole('heading', { name: 'No internet connection' })).toBeVisible();

  // 4. Back online, signing out deletes every kept page and the worker.
  await phone.setOffline(false);
  await page.goto('/portal/home');
  await expect(page.getByTestId('offline-notice')).toHaveCount(0);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL(/\/login/);
  await expect.poll(() => savedStores(page)).toEqual([]);
  await expect.poll(() => workers(page)).toBe(0);

  // 5. Another parent signing in on the same phone does not inherit the choice: nothing of theirs is kept.
  await signIn(page, second);
  await expect(toggle).not.toBeChecked();
  expect(await keptPages(page)).toEqual([]);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL(/\/login/);

  // 6. The parent who chose it finds it still on when they come back, and can turn it off, which deletes it.
  await signIn(page, first);
  await expect(toggle).toBeChecked();
  await expect.poll(() => keptPages(page), { timeout: 20000 }).toContain('/portal/home');
  await toggle.uncheck();
  await expect.poll(() => savedStores(page)).toEqual([]);
  await expect.poll(() => workers(page)).toBe(0);

  await phone.close();
});
