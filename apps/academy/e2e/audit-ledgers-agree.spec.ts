import { test, expect } from '@playwright/test';
import { signInAs } from './support/hr-seed';
import { seedFeesTenant } from './support/fees-seed';
import { todayPk } from './support/today';

// Audit fix FIN-11, seen from the Year end screen: a payment that never reached the accounts is
// listed there, the year cannot be closed on top of it without saying so, and once it is posted
// the owner closes the year.

test('a payment missing from the accounts is listed, blocks the year close, and is posted before the owner closes', async ({ page }) => {
  const { db, owner$, email: ownerEmail, tenant, challans } = await seedFeesTenant(1, 'ledger-compare-e2e');
  const enrolmentId = challans[0]!.enrolment_id as string;
  const today = todayPk();
  const fyStartYear = Number(today.slice(5, 7)) >= 7 ? Number(today.slice(0, 4)) : Number(today.slice(0, 4)) - 1;

  // The school keeps its accounts here, but its Bank account is switched off on the day a bank
  // payment comes in: the family's ledger has the payment, the accounts do not.
  expect((await owner$.rpc('ensure_chart_of_accounts')).error).toBeNull();
  await db.from('gl_account').update({ is_active: false }).eq('tenant_id', tenant).eq('code', '1010');
  const paid = await owner$.rpc('record_payment', {
    p_enrolment_id: enrolmentId,
    p_amount_paisa: 850000,
    p_mode: 'bank_challan',
    p_reference_no: 'SLIP-77',
    p_value_date: `${fyStartYear}-06-15`,
  });
  expect(paid.error).toBeNull();
  const entries = async () =>
    (await db.from('journal_entry').select('id', { count: 'exact', head: true }).eq('tenant_id', tenant).eq('source_kind', 'fee_payment')).count ?? 0;
  expect(await entries()).toBe(0);

  await signInAs(page, ownerEmail);
  await page.goto('/accounts?tab=year');
  const row = page.getByTestId('compare-fee_payment');
  await expect(row).toContainText('Fee payments');
  await expect(row).toContainText('PKR 8,500.00');
  await expect(page.getByTestId('compare-missing')).toContainText('1 record is not in the accounts');

  // Closing on top of it is refused until the owner says so in as many words.
  await page.getByRole('button', { name: 'Close year' }).click();
  await page.getByRole('button', { name: 'Close the year' }).click();
  await expect(page.getByTestId('close-unposted')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Close without them' })).toBeDisabled();
  await expect(page.getByTestId('locked-through')).toContainText('No year has been closed yet.');
  await page.getByRole('button', { name: 'Cancel' }).click();

  // The account is switched back on and the payment is posted.
  await db.from('gl_account').update({ is_active: true }).eq('tenant_id', tenant).eq('code', '1010');
  await page.getByRole('button', { name: 'Post past records' }).click();
  await expect(page.getByText('Posted 1 past record.')).toBeVisible();
  await expect(page.getByTestId('compare-clean')).toBeVisible();
  expect(await entries()).toBe(1);

  await page.getByRole('button', { name: 'Close year' }).click();
  await page.getByRole('button', { name: 'Close the year' }).click();
  await expect(page.getByText('Year closed.')).toBeVisible();
  await expect(page.getByTestId('locked-through')).toContainText('Books are closed through');
});
