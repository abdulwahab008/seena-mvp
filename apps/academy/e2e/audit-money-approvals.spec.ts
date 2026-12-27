import { test, expect } from '@playwright/test';
import { pageReady } from './support/ready';
import { seedHrTenant, signInAs, userClient } from './support/hr-seed';
import { seedFeesTenant, SEED_PASSWORD } from './support/fees-seed';

// Audit fixes FIN-10 and FIN-14, seen from the screens:
//  - a loan the accountant enters waits for the owner; the owner approves or rejects it on the loans screen,
//  - a write-off a principal asks for waits for the owner; the owner decides it beside the bad-debt list,
//  - both show in the owner's approvals inbox.

test('a loan entered by the accountant waits for the owner, who approves one and rejects another', async ({ page }) => {
  const { db, owner, mkUser, tenantId } = await seedHrTenant('loan-approval-e2e');
  const teacher = await mkUser('teacher', 'subject_teacher', { staff: {} });
  const clerk = await mkUser('clerk', 'accountant');

  await signInAs(page, clerk.email);
  await page.goto('/payroll/loans');
  await pageReady(page);
  await page.getByRole('button', { name: 'Request Loan / Advance' }).click();
  await page.locator('#staff_id').selectOption(teacher.staffId!);
  await page.locator('#principal_pkr').fill('20000');
  await page.locator('#installment_pkr').fill('5000');
  await page.getByRole('button', { name: 'Send for Approval' }).click();
  await expect(page.getByText('Sent to the owner for approval')).toBeVisible();
  await expect(page.getByTestId('loans-waiting-count')).toContainText('1 waiting');

  const { data: first } = await db.from('staff_loan').select('id, status, approved_by').eq('tenant_id', tenantId).single();
  expect(first!.status).toBe('pending');
  expect(first!.approved_by).toBeNull();
  await expect(page.getByTestId(`loan-status-${first!.id}`)).toContainText('Waiting for the owner');
  // The person who entered it has no way to approve it.
  await expect(page.getByTestId(`loan-approve-${first!.id}`)).toHaveCount(0);

  // A second request, entered the way the form does it, for the owner to turn down.
  const clerk$ = await userClient(clerk.email);
  const { data: secondId, error: secondError } = await clerk$.rpc('request_staff_loan', {
    p_staff_id: teacher.staffId!,
    p_loan_type: 'salary_advance',
    p_principal_paisa: 800000,
    p_installment_paisa: 400000,
  });
  expect(secondError).toBeNull();
  // Entering a loan as already approved is refused outright.
  const direct = await clerk$.from('staff_loan').insert({
    tenant_id: tenantId,
    campus_id: (await db.from('campus').select('id').eq('tenant_id', tenantId).single()).data!.id,
    staff_id: teacher.staffId!,
    loan_type: 'loan',
    principal_paisa: 100000,
    installment_paisa: 10000,
    disbursed_at: new Date().toISOString().slice(0, 10),
    repayment_start_month: `${new Date().toISOString().slice(0, 7)}-01`,
    status: 'active',
  });
  expect(direct.error).not.toBeNull();

  // ── The owner ────────────────────────────────────────────────────────────
  await page.context().clearCookies();
  await signInAs(page, owner.email);
  await page.goto('/approvals');
  await expect(page.getByText('Staff loans and advances')).toBeVisible();

  await page.goto('/payroll/loans');
  await pageReady(page);
  await page.getByTestId(`loan-approve-${first!.id}`).click();
  await expect(page.getByText('Approved. Recovery starts with payroll.')).toBeVisible();
  await expect
    .poll(async () => (await db.from('staff_loan').select('status, approved_by').eq('id', first!.id).single()).data)
    .toMatchObject({ status: 'active', approved_by: owner.userId });

  await page.getByTestId(`loan-reject-${secondId as string}`).click();
  await page.getByTestId(`loan-reject-note-${secondId as string}`).fill('One loan at a time');
  await page.getByTestId(`loan-reject-confirm-${secondId as string}`).click();
  await expect(page.getByText('Rejected. Nothing was paid out.')).toBeVisible();
  await expect(page.getByTestId(`loan-status-${secondId as string}`)).toContainText('Rejected');
  await expect
    .poll(async () => (await db.from('staff_loan').select('status, decision_note').eq('id', secondId as string).single()).data)
    .toMatchObject({ status: 'rejected', decision_note: 'One loan at a time' });
});

test('a write-off a principal asks for changes nothing until the owner approves it', async ({ page }) => {
  const { db, email: ownerEmail, tenant, campusId, challans } = await seedFeesTenant(1, 'writeoff-e2e');
  const enrolmentId = challans[0]!.enrolment_id as string;

  // A principal of the campus.
  const principalEmail = `principal-${tenant.slice(0, 8)}@writeoff-e2e.test`;
  const { data: created, error: createError } = await db.auth.admin.createUser({ email: principalEmail, password: SEED_PASSWORD, email_confirm: true });
  expect(createError).toBeNull();
  await db.from('app_user').insert({ user_id: created.user!.id, tenant_id: tenant, app_role: 'principal', full_name: 'Write-off Principal' });
  await db.from('user_campus').insert({ user_id: created.user!.id, tenant_id: tenant, campus_id: campusId });

  const balance = async () => {
    const { data } = await db.from('fee_ledger').select('amount_paisa, direction').eq('enrolment_id', enrolmentId);
    return (data ?? []).reduce((sum, r) => sum + (r.direction === 'debit' ? Number(r.amount_paisa) : -Number(r.amount_paisa)), 0);
  };
  const owed = await balance();
  expect(owed).toBeGreaterThan(0);

  const principal$ = await userClient(principalEmail);
  const { data: writeOffId, error: askError } = await principal$.rpc('write_off_bad_debt', {
    p_enrolment_id: enrolmentId,
    p_amount_paisa: 300000,
    p_reason: 'Family left the city',
  });
  expect(askError).toBeNull();
  expect(await balance()).toBe(owed);
  const selfApproval = await principal$.rpc('decide_bad_debt_write_off', { p_write_off_id: writeOffId as string, p_approve: true });
  expect(selfApproval.error?.message).toContain('FORBIDDEN');

  // The principal sees it waiting, with nothing to press.
  await signInAs(page, principalEmail);
  await page.goto('/fees/commitments');
  await expect(page.getByTestId(`write-off-waiting-row-${writeOffId as string}`)).toContainText('waiting for the owner');
  await expect(page.getByTestId(`write-off-approve-${writeOffId as string}`)).toHaveCount(0);

  // ── The owner ────────────────────────────────────────────────────────────
  await page.context().clearCookies();
  await signInAs(page, ownerEmail);
  await page.goto('/approvals');
  await expect(page.getByText('Bad-debt write-offs')).toBeVisible();

  await page.goto('/fees/commitments');
  await page.getByTestId(`write-off-approve-${writeOffId as string}`).click();
  await expect(page.getByText('Approved. The amount is written off.')).toBeVisible();
  await expect.poll(balance).toBe(owed - 300000);
  await expect
    .poll(async () => (await db.from('fee_bad_debt').select('status').eq('id', writeOffId as string).single()).data?.status)
    .toBe('approved');
  await expect(page.getByTestId('write-off-waiting')).toHaveCount(0);
});
