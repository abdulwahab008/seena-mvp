import { test, expect, type Page } from '@playwright/test';
import { seedFeesTenant, SEED_PASSWORD } from './support/fees-seed';
import { openCashShift } from './support/cash-shift';
import { pkNow } from './support/pk-time';

// Audit step 1.13, fee correctness, as the accounts office meets it:
//   FIN-13  challans are generated and printed for one class or section
//   FIN-04  the counter asks for what is owed today, not for arrears that were printed and since paid
//   FIN-08  a late fee is a line on the challan and is collected with it
//   FIN-09  reversing a payment reopens the challan and cancels the receipt

const lookUp = async (page: Page, challanNo: string) => {
  await page.getByTestId('counter-challan-no-input').fill(challanNo);
  await page.getByTestId('counter-lookup-button').click();
  await expect(page.getByTestId('counter-lookup-result')).toBeVisible();
};

test('one section is billed, the counter collects what is owed today with its late fee, and a reversed payment reopens the challan', async ({ page }) => {
  test.setTimeout(180000);
  const seed = await seedFeesTenant(2, 'feerules');
  const { db, owner$ } = seed;

  // A second section with one child, so "one section" can be told apart from "everyone".
  const { data: sectionA } = await db.from('class_section').select('id, class_level_id, session_id').eq('campus_id', seed.campusId).single();
  const { data: sectionB, error: sectionError } = await owner$.rpc('create_section', {
    p_campus_id: seed.campusId,
    p_session_id: sectionA!.session_id,
    p_class_level_id: sectionA!.class_level_id,
    p_name: 'B',
    p_capacity: 60,
  });
  expect(sectionError).toBeNull();
  const { data: kidB } = await owner$.rpc('create_student', { p_campus_id: seed.campusId, p_name_en: 'feerules Kid B', p_dob: '2015-01-01', p_gender: 'female' });
  const { data: enrolmentB, error: enrolError } = await owner$.rpc('enrol_student', { p_section_id: sectionB as string, p_student_id: kidB as string });
  expect(enrolError).toBeNull();

  const now = pkNow();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const nextMonth = next.toISOString().slice(0, 7);

  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(seed.email);
  await page.getByLabel('Password').fill(SEED_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  // ── FIN-13: next month's challans for section A only ──────────────────────────────────────
  await page.goto('/fees/challans');
  await page.waitForLoadState('networkidle');
  await page.getByTestId('challan-period-input').fill(nextMonth);
  await page.getByTestId('challan-class-select').selectOption(sectionA!.class_level_id);
  await page.getByTestId('challan-section-select').selectOption(sectionA!.id);
  await expect(page.getByTestId('challan-scope')).toContainText('A');
  await expect(page.getByTestId('challan-batch-pdf')).toHaveAttribute('href', new RegExp(`section=${sectionA!.id}`));
  await page.getByTestId('generate-button').click();
  await expect(page.getByText('Challans generated.')).toBeVisible();

  const { data: nextChallans } = await db.from('fee_challan').select('id, challan_no, enrolment_id, net_paisa, arrears_paisa').eq('campus_id', seed.campusId).eq('billing_period', `${nextMonth}-01`);
  expect(nextChallans).toHaveLength(2);
  expect(nextChallans!.some((c) => c.enrolment_id === enrolmentB)).toBe(false);
  const { data: batch } = await db.from('fee_challan_batch').select('section_id').eq('campus_id', seed.campusId).eq('billing_period', `${nextMonth}-01`).single();
  expect(batch!.section_id).toBe(sectionA!.id);

  // The print file follows the same choice: section B has nothing for next month, section A has
  // its two challans (200 where a PDF renderer is installed, 503 where it is not).
  const pdfOf = (section: string) => page.request.get(`/api/challans/batch/pdf?campus=${seed.campusId}&period=${nextMonth}-01&section=${section}`);
  expect((await pdfOf(sectionB as string)).status()).toBe(404);
  expect([200, 503]).toContain((await pdfOf(sectionA!.id)).status());

  // A month with nothing to print says so on the screen instead of showing raw JSON.
  await page.goto(`/api/challans/batch/pdf?campus=${seed.campusId}&period=2019-01-01`);
  await expect(page).toHaveURL(/\/fees\/challans\?print=2019-01/);
  await expect(page.getByTestId('challan-print-none')).toBeVisible();

  // ── FIN-08 and FIN-04: this month is overdue with a PKR 100 late fee ──────────────────────
  const first = seed.challans[0]!;
  const later = nextChallans!.find((c) => c.enrolment_id === first.enrolment_id)!;
  // This month was unpaid when next month was issued, so next month's challan prints it as arrears.
  expect(later.arrears_paisa).toBe(850000);
  expect(later.net_paisa).toBe(1700000);
  expect((await db.from('late_fee_rule').insert({ tenant_id: seed.tenant, campus_id: seed.campusId, session_id: sectionA!.session_id, grace_days: 0, basis: 'flat', amount_paisa: 10000, effective_from: '2000-01-01' })).error).toBeNull();
  expect((await db.from('fee_challan').update({ due_date: new Date(now.getTime() - 6 * 86400000).toISOString().slice(0, 10) }).eq('id', first.id)).error).toBeNull();

  await openCashShift(page);
  await lookUp(page, later.challan_no);
  await expect(page.getByTestId('counter-lookup-result')).toContainText('Still due PKR 17,100');
  // The earlier month's late fee is part of the earlier dues.
  await expect(page.getByTestId('counter-due-breakdown')).toHaveText('Still due is this challan PKR 8,500 + earlier dues PKR 8,600');

  // The overdue month is paid in full, late fee and all.
  await lookUp(page, first.challan_no);
  await expect(page.getByTestId('counter-lookup-result')).toContainText('Still due PKR 8,600');
  await expect(page.getByTestId('counter-due-breakdown')).toHaveText('Still due is this challan PKR 8,600 (late fee PKR 100 included)');
  await expect(page.getByTestId('counter-amount-input')).toHaveValue('8600');
  await page.getByTestId('counter-collect-button').click();
  await expect(page.getByText('Payment collected.')).toBeVisible();

  const paid = await db.from('fee_challan').select('status, net_paisa').eq('id', first.id).single();
  expect(paid.data).toEqual({ status: 'paid', net_paisa: 860000 });
  const lateLine = await db.from('fee_challan_line').select('net_paisa').eq('challan_id', first.id).eq('line_type', 'late_fee');
  expect(lateLine.data).toEqual([{ net_paisa: 10000 }]);

  // Next month still prints PKR 17,000, but only its own PKR 8,500 is owed now.
  await page.reload();
  await page.waitForLoadState('networkidle');
  await lookUp(page, later.challan_no);
  await expect(page.getByTestId('counter-lookup-result')).toContainText('Total PKR 17,000');
  await expect(page.getByTestId('counter-lookup-result')).toContainText('Still due PKR 8,500');
  await expect(page.getByTestId('counter-due-breakdown')).toHaveCount(0);
  await expect(page.getByTestId('counter-amount-input')).toHaveValue('8500');

  // ── FIN-09: the payment is taken back ─────────────────────────────────────────────────────
  const { data: enrolment } = await db.from('enrolment').select('student_id').eq('id', first.enrolment_id).single();
  const { data: payment } = await db.from('fee_payment').select('id').eq('enrolment_id', first.enrolment_id).single();
  await page.goto(`/students/${enrolment!.student_id}`);
  await page.waitForLoadState('networkidle');
  await page.getByTestId(`payment-reverse-${payment!.id}`).click();
  await page.getByTestId(`payment-reverse-reason-${payment!.id}`).fill('Entered against the wrong child');
  await page.getByTestId(`payment-reverse-confirm-${payment!.id}`).click();
  await expect(page.getByText('Payment reversed.', { exact: false })).toBeVisible();
  await expect(page.getByTestId(`payment-reversed-${payment!.id}`)).toContainText('Entered against the wrong child');
  await expect(page.getByTestId(`payment-reverse-${payment!.id}`)).toHaveCount(0);

  const reopened = await db.from('fee_challan').select('status').eq('id', first.id).single();
  expect(reopened.data!.status).toBe('unpaid');
  const receipt = await db.from('fee_receipt').select('voided_at').eq('payment_id', payment!.id).single();
  expect(receipt.data!.voided_at).not.toBeNull();

  await page.goto('/fees/counter');
  await page.waitForLoadState('networkidle');
  await lookUp(page, first.challan_no);
  await expect(page.getByTestId('counter-lookup-result')).toContainText('Still due PKR 8,600');
});
