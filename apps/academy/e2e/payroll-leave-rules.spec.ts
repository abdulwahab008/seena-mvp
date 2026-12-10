import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs, userClient } from './support/hr-seed';

// Audit step 1.14: payroll and leave correctness (FIN-06, FIN-07, HR-04).

const pkToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

test('a locked payroll run is marked paid, with its date and bank reference', async ({ page }) => {
  test.setTimeout(120000);
  const { db, tenantId, campusId, mkUser, owner } = await seedHrTenant('paid-e2e');
  const a = await mkUser('emp-a', 'subject_teacher', { staff: { doj: '2025-01-01' } });
  await db.from('employee_salary_structure').insert({ tenant_id: tenantId, campus_id: campusId, staff_id: a.staffId!, validity: '[2026-01-01,2026-12-31]', basic_paisa: 7000000 });
  // A second employee whose loan instalment is larger than a month's pay.
  const b = await mkUser('emp-b', 'subject_teacher', { staff: { doj: '2025-01-01' } });
  await db.from('employee_salary_structure').insert({ tenant_id: tenantId, campus_id: campusId, staff_id: b.staffId!, validity: '[2026-01-01,2026-12-31]', basic_paisa: 3000000 });
  await db.from('staff_loan').insert({
    tenant_id: tenantId, campus_id: campusId, staff_id: b.staffId!, loan_type: 'loan', principal_paisa: 90000000, installment_paisa: 30000000,
    disbursed_at: '2026-08-01', repayment_start_month: '2026-08-01', status: 'active',
  });

  const o = await userClient(owner.email);
  const { data: runId, error } = await o.rpc('generate_payroll_run', { p_campus_id: campusId, p_period_date: '2026-08-01' });
  expect(error).toBeNull();

  // FIN-06: the recovery is what the pay could cover, never more, and the loan fell by exactly that.
  const { data: line } = await db
    .from('payroll_run_line')
    .select('gross_paisa, net_paisa, loan_recovery_paisa, attendance_deduction_paisa, tax_withholding_paisa, other_deductions_paisa')
    .eq('payroll_run_id', runId as string)
    .eq('staff_id', b.staffId!)
    .single();
  expect(line!.gross_paisa).toBeGreaterThan(3000000);
  expect(line!.loan_recovery_paisa).toBeGreaterThan(0);
  expect(line!.loan_recovery_paisa).toBeLessThan(30000000);
  expect(line!.net_paisa).toBeGreaterThanOrEqual(0);
  expect(line!.net_paisa).toBe(line!.gross_paisa - line!.attendance_deduction_paisa - line!.tax_withholding_paisa - line!.other_deductions_paisa - line!.loan_recovery_paisa);
  const { data: recovered } = await db.from('staff_loan_recovery').select('amount_paisa').eq('payroll_run_id', runId as string);
  expect((recovered ?? []).reduce((s, r) => s + r.amount_paisa, 0)).toBe(line!.loan_recovery_paisa);

  // The school keeps accounts, so the run posts to them.
  const { error: coaErr } = await o.rpc('ensure_chart_of_accounts');
  expect(coaErr).toBeNull();
  await o.rpc('fn_submit_payroll_for_approval', { p_run_id: runId as string });
  await o.rpc('fn_approve_payroll_run', { p_run_id: runId as string });
  const { error: lockErr } = await o.rpc('fn_lock_payroll_run', { p_run_id: runId as string });
  expect(lockErr).toBeNull();

  // FIN-07: the owner records the payment from the runs list.
  await signInAs(page, owner.email);
  await page.goto('/payroll/runs');
  await page.waitForLoadState('networkidle');
  await page.getByTestId(`run-mark-paid-${runId}`).click();
  await page.getByTestId('run-paid-on-input').fill('2026-09-02');
  await page.getByTestId('run-payment-reference-input').fill('HBL-BATCH-77');
  await page.getByTestId('run-mark-paid-confirm').click();
  await expect(page.getByText('Payroll run marked paid.')).toBeVisible();
  await expect(page.getByTestId(`run-paid-on-${runId}`)).toContainText('Paid on 2026-09-02');
  await expect(page.getByTestId(`run-paid-on-${runId}`)).toContainText('HBL-BATCH-77');
  await expect(page.getByTestId(`run-mark-paid-${runId}`)).toHaveCount(0);

  const { data: run } = await db.from('payroll_run').select('status, paid_on, payment_reference, paid_by').eq('id', runId as string).single();
  expect(run).toMatchObject({ status: 'paid', paid_on: '2026-09-02', payment_reference: 'HBL-BATCH-77' });
  expect(run!.paid_by).toBe(owner.userId);

  // The accounts clear salaries payable on the day the money left, not the day it was typed in.
  const { data: voucher } = await db.from('journal_entry').select('entry_date').eq('tenant_id', tenantId).eq('source_kind', 'payroll_payment').eq('source_id', runId as string).single();
  expect(voucher!.entry_date).toBe('2026-09-02');

  // It cannot be recorded twice.
  const { error: again } = await o.rpc('mark_payroll_run_paid', { p_run_id: runId as string, p_paid_on: '2026-09-03', p_reference: null });
  expect(again?.message).toContain('RUN_ALREADY_PAID');
});

test('leave that has started is cancelled by HR, not by the employee', async ({ page, browser, baseURL }) => {
  test.setTimeout(120000);
  const { db, tenantId, campusId, mkUser, owner } = await seedHrTenant('leave-cancel-e2e');
  const t = await mkUser('teacher', 'subject_teacher', { staff: { doj: '2025-01-01' } });
  const { data: leaveType } = await db.from('leave_type').insert({ tenant_id: tenantId, code: 'CASUAL', name_en: 'Casual Leave', entitlement_days: 10 }).select('id').single();
  const today = pkToday();
  const later = addDays(today, 21);
  const approved = (from: string) => ({
    tenant_id: tenantId, campus_id: campusId, staff_id: t.staffId!, leave_type_id: leaveType!.id, from_date: from, to_date: from, working_days: 1,
    status: 'approved', decided_at: new Date(0).toISOString(),
  });
  const { data: started } = await db.from('leave_application').insert(approved(today)).select('id').single();
  const { data: upcoming } = await db.from('leave_application').insert(approved(later)).select('id').single();
  // What approving the leave wrote on the staff register for today.
  const { error: attErr } = await db.from('staff_attendance').insert({ tenant_id: tenantId, campus_id: campusId, staff_id: t.staffId!, att_date: today, status: 'on_leave', source: 'leave' });
  expect(attErr).toBeNull();

  // The employee: leave still ahead can be cancelled; leave that has started cannot.
  const ctx = await browser.newContext({ baseURL: baseURL ?? undefined });
  const tp = await ctx.newPage();
  await signInAs(tp, t.email);
  await tp.goto('/leave');
  await tp.waitForLoadState('networkidle');
  await expect(tp.getByTestId(`leave-started-${started!.id}`)).toBeVisible();
  await expect(tp.getByTestId(`leave-cancel-${started!.id}`)).toHaveCount(0);
  await tp.getByTestId(`leave-cancel-${upcoming!.id}`).click();
  await expect(tp.getByText('Application cancelled.')).toBeVisible();

  // The rule is in the database, not only on the screen.
  const tc = await userClient(t.email);
  const { error: refused } = await tc.rpc('cancel_leave_application', { p_application_id: started!.id });
  expect(refused?.message).toContain('LEAVE_ALREADY_STARTED');
  const { data: still } = await db.from('leave_application').select('status').eq('id', started!.id).single();
  expect(still!.status).toBe('approved');
  await ctx.close();

  // The owner cancels it from the staff leave roster, and the day comes off the staff register.
  await signInAs(page, owner.email);
  await page.goto('/leave');
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Staff Leave Roster' }).click();
  await page.getByTestId(`roster-cancel-${started!.id}`).click();
  await page.getByTestId('confirm-action').click();
  await expect(page.getByText('Application cancelled successfully.')).toBeVisible();
  const { data: after } = await db.from('leave_application').select('status').eq('id', started!.id).single();
  expect(after!.status).toBe('cancelled');
  const { count: register } = await db.from('staff_attendance').select('id', { count: 'exact', head: true }).eq('staff_id', t.staffId!).eq('att_date', today);
  expect(register).toBe(0);
});
