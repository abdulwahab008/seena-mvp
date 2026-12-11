import { test, expect } from '@playwright/test';
import { seedFeesTenant, SEED_PASSWORD } from './support/fees-seed';

// FR-P02: a vehicle register that shows an expired fitness certificate and refuses the bus at the database.

test('the register flags an expired fitness certificate and the database refuses the assignment', async ({ page }) => {
  test.setTimeout(120000);
  const { email, owner$, campusId } = await seedFeesTenant(0, 'veh-e2e');

  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(SEED_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/login/);

  await page.goto('/transport/fleet');
  const form = page.getByTestId('vehicle-form');
  await form.getByLabel(/Registration no/).fill('LEB-1234');
  await form.getByLabel(/Seats/).fill('42');
  await page.getByTestId('vehicle-form-submit').click();
  await expect(page.getByTestId('vehicle-row')).toHaveCount(1);

  const doc = page.getByTestId('document-form');
  await doc.getByLabel(/Vehicle/).selectOption({ label: 'LEB-1234' });
  await doc.getByLabel(/Document \*/).selectOption('fitness');
  await doc.getByLabel(/Expires on/).fill('2026-07-01');
  await page.getByTestId('document-form-submit').click();
  await expect(page.getByTestId('doc-fitness')).toContainText('expired');

  const { data: veh } = await owner$.from('transport_vehicle').select('id').eq('campus_id', campusId).single();
  const { error } = await owner$.rpc('assert_vehicle_roadworthy', { p_vehicle_id: veh!.id, p_on: '2026-07-29' });
  expect(error?.message).toContain('fitness certificate expired 28 days ago');
});

// The document form builds the scan's path from the school's id. The page used to read that id with
// a query that only answered when the school had a single staff account, so in any real school the
// path had no school in it and the upload was refused. The id now comes with the page frame.
test('a scanned document uploads in a school with more than one staff account', async ({ page }) => {
  test.setTimeout(120000);
  const { db, email, tenant, campusId } = await seedFeesTenant(0, 'veh-scan');
  const { data: second } = await db.auth.admin.createUser({ email: `manager-${tenant.slice(0, 8)}@veh-scan.test`, password: SEED_PASSWORD, email_confirm: true });
  await db.from('app_user').insert({ user_id: second.user!.id, tenant_id: tenant, app_role: 'transport_manager', full_name: 'Second Account' });
  await db.from('user_campus').insert({ user_id: second.user!.id, tenant_id: tenant, campus_id: campusId });

  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(SEED_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/login/);

  await page.goto('/transport/fleet');
  const form = page.getByTestId('vehicle-form');
  await form.getByLabel(/Registration no/).fill('LEB-5678');
  await form.getByLabel(/Seats/).fill('30');
  await page.getByTestId('vehicle-form-submit').click();
  await expect(page.getByTestId('vehicle-row')).toHaveCount(1);

  const doc = page.getByTestId('document-form');
  await doc.getByLabel(/Vehicle/).selectOption({ label: 'LEB-5678' });
  await doc.getByLabel(/Document \*/).selectOption('insurance');
  await doc.getByLabel(/Expires on/).fill('2027-07-01');
  await doc.locator('input[type="file"]').setInputFiles({ name: 'insurance.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n% a small test scan\n%%EOF\n') });
  await page.getByTestId('document-form-submit').click();
  await expect(page.getByText('Document recorded.')).toBeVisible();

  const { data: saved } = await db.from('transport_vehicle_document').select('file_path').eq('tenant_id', tenant).eq('doc_type', 'insurance').single();
  expect(saved?.file_path?.startsWith(`${tenant}/`)).toBe(true);
});
