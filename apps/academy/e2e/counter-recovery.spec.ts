import { test, expect } from '@playwright/test';
import { seedFeesTenant } from './support/fees-seed';
import { signInAs } from './support/hr-seed';
import { openCashShift } from './support/cash-shift';
import { pageReady } from './support/ready';

test('a lost family payment reply returns both original receipts without charging either child again', async ({
  page,
}) => {
  const seed = await seedFeesTenant(2, 'family-recovery');
  const { data: kids } = await seed.db.from('student').select('id').eq('tenant_id', seed.tenant);
  const { data: id, error } = await seed.owner$.rpc('link_family_group', {
    p_student_ids: kids!.map((kid) => kid.id),
  });
  if (error) throw error;
  const { data: family } = await seed.db
    .from('family_group')
    .select('family_no')
    .eq('id', id as string)
    .single();
  await signInAs(page, seed.email);
  await openCashShift(page);
  await page.locator('#family-query').fill(String(family!.family_no));
  await page.getByRole('button', { name: 'Find family' }).click();
  await page.locator('#family-amount').fill('10000');

  let intercepted = false;
  await page.route('**/fees/counter*', async (route) => {
    const req = route.request();
    if (intercepted || req.method() !== 'POST' || !req.headers()['next-action'])
      return route.continue();
    intercepted = true;
    expect((await route.fetch({ maxRetries: 0 })).status()).toBe(200);
    await route.abort('connectionreset');
  });
  await page.getByRole('button', { name: 'Receive payment' }).click();
  const panel = page.getByTestId('payment-recovery');
  await expect(panel).toContainText('Payment status unknown');
  await page.reload();
  await pageReady(page);
  await panel.getByRole('button', { name: 'Check payment status' }).click();
  await expect(panel).toContainText('Do not collect again');
  await expect(panel.locator('li')).toHaveCount(2);
  await expect(panel.getByText('Retry same payment')).toHaveCount(0);
  const { data: payments } = await seed.db
    .from('fee_payment')
    .select('amount_paisa')
    .eq('tenant_id', seed.tenant);
  expect(payments?.map((p) => p.amount_paisa).sort((a, b) => a - b)).toEqual([150000, 850000]);
});

for (const saved of [false, true]) {
  test(`recover the original cash attempt when the connection drops ${saved ? 'after' : 'before'} saving`, async ({
    page,
  }) => {
    const s = await seedFeesTenant(1, 'cash-recovery');
    const payments = async () => {
      const { data, error } = await s.db
        .from('fee_payment')
        .select('amount_paisa')
        .eq('tenant_id', s.tenant);
      if (error) throw error;
      return data?.map((row) => row.amount_paisa);
    };
    await signInAs(page, s.email);
    await openCashShift(page);
    await page.getByTestId('counter-challan-no-input').fill(s.challans[0]!.challan_no);
    await page.getByTestId('counter-lookup-button').click();
    const amount = page.getByTestId('counter-amount-input');
    await expect(amount).toHaveValue('8500');
    await amount.fill('2500');

    let intercepted = false;
    await page.route('**/fees/counter*', async (route) => {
      const req = route.request();
      if (intercepted || req.method() !== 'POST' || !req.headers()['next-action'])
        return route.continue();
      intercepted = true;
      if (saved) expect((await route.fetch({ maxRetries: 0 })).status()).toBe(200);
      await route.abort('connectionreset');
    });
    await page.getByTestId('counter-collect-button').click();
    const panel = page.getByTestId('payment-recovery');
    await expect(panel).toContainText('Payment status unknown');
    expect(await payments()).toEqual(saved ? [250000] : []);
    await page.reload();
    await pageReady(page);
    await expect(page.getByTestId('counter-collect-button')).toHaveCount(0);

    // A second network error is not evidence that the payment is missing.
    await page.route('**/fees/counter*', (route) => {
      if (route.request().headers()['next-action']) return route.abort('connectionreset');
      return route.fallback();
    });
    const checkStatus = panel.getByRole('button', { name: 'Check payment status' });
    await checkStatus.click();
    await expect(panel).toContainText('Could not verify the receipt');
    await expect(panel.getByText('Retry same payment')).toHaveCount(0);
    expect(await payments()).toEqual(saved ? [250000] : []);
    await page.unroute('**/fees/counter*');
    await checkStatus.click();
    if (!saved) {
      await expect(panel).toContainText('No receipt found');
      expect(await payments()).toEqual([]);
      await panel.getByRole('button', { name: 'Retry same payment' }).click();
    }
    await expect(panel).toContainText('Payment recorded');
    await expect(panel).toContainText('RCP-');
    await expect(page.getByTestId('shift-panel')).toContainText('1 cash receipt, total PKR 2,500');
    await expect(panel.getByText('Retry same payment')).toHaveCount(0);
    await panel.getByRole('button', { name: 'Return to counter' }).click();
    await page.getByTestId('counter-challan-no-input').fill(s.challans[0]!.challan_no);
    await page.getByTestId('counter-lookup-button').click();
    await expect(amount).toHaveValue('6000');
    expect(await payments()).toEqual([250000]);
    const { data } = await s.db
      .from('fee_receipt')
      .select('printed_count, voided_at')
      .eq('tenant_id', s.tenant);
    expect(data).toEqual([{ printed_count: 0, voided_at: null }]);
  });
}
