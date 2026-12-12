import { test, expect } from '@playwright/test';
import { seedFeesTenant, SEED_PASSWORD } from './support/fees-seed';

// Audit UX-07: a short panel says when it shows only its latest rows, a work list is read in full,
// and a sale can be returned from its own receipt however old it is.

async function signIn(page: import('@playwright/test').Page, email: string) {
  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(SEED_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

test('fee reminders count every open call and say the log is the latest 30', async ({ page }) => {
  test.setTimeout(120000);
  const { db, email, tenant, campusId, challans } = await seedFeesTenant(1, 'short-lists-fees');
  const guardian = await db.from('guardian').insert({ tenant_id: tenant, name_en: 'Reminder Father', phone_e164: '+923005550101' }).select('id').single();
  expect(guardian.error).toBeNull();
  // 31 open calls: the heading used to stop at 30.
  const tasks = Array.from({ length: 31 }, (_, i) => ({
    tenant_id: tenant,
    campus_id: campusId,
    guardian_id: guardian.data!.id,
    rung_code: 'call',
    summary: `Call family ${i + 1}`,
    total_due_paisa: 100000,
  }));
  expect((await db.from('fee_follow_up_task').insert(tasks)).error).toBeNull();
  // 31 reminders sent: the log shows the latest 30 and says so.
  const logs = Array.from({ length: 31 }, (_, i) => ({
    tenant_id: tenant,
    campus_id: campusId,
    challan_id: challans[0]!.id,
    rung_code: `R${String(i + 1).padStart(2, '0')}`,
    channel: 'sms',
    status: 'queued',
  }));
  expect((await db.from('fee_reminder_log').insert(logs)).error).toBeNull();

  await signIn(page, email);
  await page.goto('/fees/reminders');
  await expect(page.getByText('Open follow-up calls (31)')).toBeVisible();
  await expect(page.getByTestId('follow-up-tasks').locator('p')).toHaveCount(31);
  await expect(page.getByTestId('reminder-log').getByTestId('latest-only')).toHaveText('The latest 30 reminders are shown; older ones are not listed here.');
});

test('an item is returned from the sale receipt itself', async ({ page }) => {
  test.setTimeout(120000);
  const { db, owner$, email, tenant, campusId } = await seedFeesTenant(1, 'short-lists-sale');
  const { data: student } = await db.from('student').select('id').eq('tenant_id', tenant).single();
  const { data: shirt } = await db.from('inv_item').insert({ tenant_id: tenant, item_code: 'SHIRT-28', name: 'School shirt', category: 'uniform', size: '28', sale_price: 120000 }).select('id').single();
  const { data: store, error: storeError } = await owner$.rpc('create_inv_store', { p_campus_id: campusId, p_name: 'Main Store' });
  expect(storeError).toBeNull();
  expect((await owner$.rpc('post_stock_movement', { p_store_id: store as string, p_item_id: shirt!.id, p_type: 'receipt', p_qty: 10 })).error).toBeNull();
  const { data: sale, error: saleError } = await owner$.rpc('create_sale', { p_student_id: student!.id, p_settlement: 'cash', p_lines: [{ item_id: shirt!.id, qty: 2, from_package: false }] });
  const saleId = (sale as { sale_id: string }).sale_id;
  expect(saleError).toBeNull();

  await signIn(page, email);
  await page.goto(`/inventory/sales/${saleId}`);
  const form = page.getByTestId('receipt-return-form');
  await form.getByLabel('Item').selectOption({ label: 'SHIRT-28 · School shirt (28)' });
  await form.getByLabel('Quantity').fill('1');
  await page.getByTestId('receipt-return-form-submit').click();
  await expect
    .poll(async () => (await db.from('inv_sale').select('doc_type, total').eq('tenant_id', tenant).eq('doc_type', 'credit_note')).data)
    .toEqual([{ doc_type: 'credit_note', total: 120000 }]);

  // The receipts list is paged with a true total and has no "latest" cut.
  await page.goto('/inventory/sales');
  await expect(page.getByTestId('receipt-row')).toHaveCount(2);
  await expect(page.getByTestId('pager-range')).toHaveText('Showing 1–2 of 2 receipts and credit notes');
});
