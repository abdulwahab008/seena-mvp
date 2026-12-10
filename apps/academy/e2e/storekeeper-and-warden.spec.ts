import { test, expect, type Browser, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { seedFeesTenant, SEED_PASSWORD } from './support/fees-seed';

// Audit finding HR-15: the shop and the hostel had no role of their own, and the menu did not
// follow the database (it offered pages that refused the person and hid pages that worked).
//   * a storekeeper signs in, finds the stores in the menu, and sells at the counter;
//   * a principal sees the same stock pages without the forms that used to fail for them;
//   * a hostel warden signs in and takes roll call, and is not shown hostel fees;
//   * a teacher named as a block's warden is shown the hostel, another teacher is not.

type Seed = Awaited<ReturnType<typeof seedFeesTenant>>;

async function seedUser(seed: Seed, role: string): Promise<{ email: string; userId: string }> {
  const email = `${role.replace(/_/g, '-')}-${randomUUID().slice(0, 8)}@roles-227-e2e.test`;
  const { data: created, error: e1 } = await seed.db.auth.admin.createUser({ email, password: SEED_PASSWORD, email_confirm: true });
  if (e1 || !created.user) throw e1 ?? new Error(`${role} creation failed`);
  const { error: e2 } = await seed.db.from('app_user').insert({ user_id: created.user.id, tenant_id: seed.tenant, app_role: role, full_name: `E2E ${role}` });
  if (e2) throw e2;
  const { error: e3 } = await seed.db.from('user_campus').insert({ user_id: created.user.id, tenant_id: seed.tenant, campus_id: seed.campusId });
  if (e3) throw e3;
  return { email, userId: created.user.id };
}

async function signIn(page: Page, email: string) {
  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(SEED_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

/** A second person at their own browser, so nobody has to sign out. */
async function signedInPage(browser: Browser, email: string): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, email);
  return page;
}

const mainNav = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const sectionButton = (page: Page, name: string) => mainNav(page).getByRole('button', { name, exact: true });
const navLink = (page: Page, name: string) => mainNav(page).getByRole('link', { name, exact: true });

test('a storekeeper finds the stores and sells at the counter; a principal sees stock without the forms', async ({ page, browser }) => {
  test.setTimeout(120000);
  const seed = await seedFeesTenant(1, 'storekeeper-e2e');
  const { db, tenant, campusId } = seed;
  const { data: student } = await db.from('student').select('id, gr_number, name_en').eq('tenant_id', tenant).single();
  const { data: shirt } = await db.from('inv_item').insert({ tenant_id: tenant, item_code: 'SHIRT-26', name: 'School shirt', category: 'uniform', size: '26', sale_price: 120000 }).select('id').single();
  const storekeeper = await seedUser(seed, 'storekeeper');
  const principal = await seedUser(seed, 'principal');

  await signIn(page, storekeeper.email);

  // The menu: the stores, and none of the money or the hostel.
  await sectionButton(page, 'Stores & Assets').click();
  await expect(navLink(page, 'Stores and Stock')).toBeVisible();
  await expect(navLink(page, 'Counter Sales')).toBeVisible();
  await expect(navLink(page, 'Purchase Orders')).toBeVisible();
  await expect(navLink(page, 'Shop Profit')).toHaveCount(0);
  await expect(navLink(page, 'Shop Dashboard')).toHaveCount(0);
  for (const closed of ['Hostel', 'Payroll', 'Accounts', 'Library']) await expect(sectionButton(page, closed)).toHaveCount(0);

  // Keeping stock: the forms are theirs, and the database takes the work. Signed in as the
  // storekeeper on a client of their own, as the page's actions are.
  await page.goto('/inventory');
  await page.waitForLoadState('networkidle');
  await expect(page.getByTestId('stock-forms')).toBeVisible();
  await expect(page.getByTestId('stock-view-only')).toHaveCount(0);
  const keeper$ = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321', process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  await keeper$.auth.signInWithPassword({ email: storekeeper.email, password: SEED_PASSWORD });
  const { data: store, error: storeError } = await keeper$.rpc('create_inv_store', { p_campus_id: campusId, p_name: 'Shop Counter' });
  expect(storeError).toBeNull();
  const { error: receiptError } = await keeper$.rpc('post_stock_movement', { p_store_id: store as string, p_item_id: shirt!.id, p_type: 'receipt', p_qty: 20 });
  expect(receiptError).toBeNull();
  // What they do not get, asked of the database directly.
  const { error: profitError } = await keeper$.rpc('inventory_profit', { p_from: '2026-01-01', p_to: '2027-12-31' });
  expect(profitError?.message).toContain('FORBIDDEN');
  const { error: windowError } = await keeper$.rpc('set_inv_return_window', { p_days: 30 });
  expect(windowError?.message).toContain('FORBIDDEN');

  // Selling at the counter, on the screen.
  await page.goto(`/inventory/sales?gr=${student!.gr_number}`);
  await expect(page.getByTestId('counter-view-only')).toHaveCount(0);
  await expect(page.getByTestId('sale-student')).toContainText(student!.name_en);
  await page.getByLabel('Quantity of SHIRT-26').fill('2');
  await expect(page.getByTestId('sale-total')).toContainText('2,400');
  await page.getByTestId('sale-submit').click();
  await expect(page).toHaveURL(/\/inventory\/sales\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('receipt-total')).toContainText('PKR 2,400');
  const { data: onHand } = await db.from('inv_stock_movement').select('qty').eq('tenant_id', tenant).eq('item_id', shirt!.id);
  expect((onHand ?? []).reduce((n, m) => n + Number(m.qty), 0)).toBe(18);

  // A principal reads the stores. They used to be shown every form, and each one refused them.
  const principalPage = await signedInPage(browser, principal.email);
  await principalPage.goto('/inventory');
  await principalPage.waitForLoadState('networkidle');
  await expect(principalPage.getByTestId('stock-view-only')).toBeVisible();
  await expect(principalPage.getByTestId('stock-forms')).toHaveCount(0);
  await expect(principalPage.getByText('Shop Counter').first()).toBeVisible();
  await principalPage.goto('/inventory/sales');
  await principalPage.waitForLoadState('networkidle');
  await expect(principalPage.getByTestId('counter-view-only')).toBeVisible();
  await principalPage.context().close();
});

test('a hostel warden takes roll call and is not shown hostel fees; a teacher named on a block is shown the hostel', async ({ page, browser }) => {
  test.setTimeout(120000);
  const seed = await seedFeesTenant(1, 'warden-e2e');
  const { db, owner$, tenant, campusId } = seed;
  const warden = await seedUser(seed, 'hostel_warden');
  const namedTeacher = await seedUser(seed, 'class_teacher');
  const otherTeacher = await seedUser(seed, 'class_teacher');
  const { data: staff, error: staffError } = await db
    .from('staff')
    .insert({ tenant_id: tenant, campus_id: campusId, user_id: namedTeacher.userId, employee_code: `E-${randomUUID().slice(0, 6)}`, cnic: '35202-7654321-1', gender: 'male', full_name: 'Teacher And Warden' })
    .select('id')
    .single();
  expect(staffError).toBeNull();
  const block = await owner$.rpc('create_hostel_block', { p_campus_id: campusId, p_code: 'IQ', p_name: 'Iqbal Block', p_gender: 'male', p_rooms: 2, p_beds_per_room: 2, p_warden_staff_id: staff!.id });
  expect(block.error).toBeNull();
  const { data: students } = await db.from('student').select('id, name_en').eq('tenant_id', tenant);
  const { data: bed } = await db.from('hostel_bed').select('id').eq('bed_code', 'IQ-101-B1').eq('tenant_id', tenant).single();
  const start = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
  const alloc = await owner$.rpc('allocate_bed', { p_student_id: students![0]!.id, p_bed_id: bed!.id, p_from: start });
  expect(alloc.error).toBeNull();

  // The warden: the hostel in the menu, without its fees, and nothing of the stores or the money.
  await signIn(page, warden.email);
  await sectionButton(page, 'Hostel').click();
  await expect(navLink(page, 'Roll Call')).toBeVisible();
  await expect(navLink(page, 'Gate Passes')).toBeVisible();
  await expect(navLink(page, 'Hostel & Mess Fees')).toHaveCount(0);
  for (const closed of ['Stores & Assets', 'Payroll', 'Accounts']) await expect(sectionButton(page, closed)).toHaveCount(0);

  await navLink(page, 'Roll Call').click();
  await expect(page).toHaveURL(/\/hostel\/roll-call/);
  await page.waitForLoadState('networkidle');
  const row = page.getByTestId('roll-call-row').filter({ hasText: students![0]!.name_en });
  await expect(row).toContainText('IQ-101-B1');
  await row.getByLabel('Absent').check();
  await page.getByRole('button', { name: 'Save roll call' }).click();
  await expect(page.getByText('Roll call saved for 1 residents.')).toBeVisible();
  const { data: marked } = await db.from('hostel_roll_call').select('status, marked_by').eq('tenant_id', tenant);
  expect(marked).toEqual([{ status: 'absent', marked_by: warden.userId }]);

  // A teacher named as the block's warden keeps the teacher's role and is shown the hostel too.
  const namedPage = await signedInPage(browser, namedTeacher.email);
  await sectionButton(namedPage, 'Hostel').click();
  await expect(navLink(namedPage, 'Roll Call')).toBeVisible();
  await expect(navLink(namedPage, 'Hostel & Mess Fees')).toHaveCount(0);
  await namedPage.goto('/hostel/roll-call');
  await expect(namedPage.getByTestId('roll-call-row').filter({ hasText: students![0]!.name_en })).toBeVisible();
  await namedPage.context().close();

  // A teacher named on no block is not.
  const otherPage = await signedInPage(browser, otherTeacher.email);
  await expect(sectionButton(otherPage, 'Hostel')).toHaveCount(0);
  await otherPage.context().close();
});
