import { test, expect } from '@playwright/test';
import { seedFeesTenant, SEED_PASSWORD } from './support/fees-seed';

// FR-T16 and audit HR-03: nothing is purged until the school has turned purging on and someone
// has read the list and approved it; a student on legal hold is kept; the nightly worker then
// removes the identifiers of a long-departed student.

const SECRET = process.env.EXPORT_WORKER_SECRET!;

test('purging is off until turned on, a list must be approved, and a legal hold keeps a student', async ({ page, request }) => {
  test.setTimeout(150000);
  const { db, tenant, campusId } = await seedFeesTenant(2, 'retention-e2e');
  const email = `sa-${tenant.slice(0, 8)}@retention-e2e.test`;
  const { data: u } = await db.auth.admin.createUser({ email, password: SEED_PASSWORD, email_confirm: true });
  await db.from('app_user').insert({ user_id: u.user!.id, tenant_id: tenant, app_role: 'super_admin', full_name: 'Retention SA' });
  await db.from('user_campus').insert({ user_id: u.user!.id, tenant_id: tenant, campus_id: campusId });

  // Two students who left in 2012. One will be put on hold.
  const { data: enrolments } = await db.from('enrolment').select('id, student_id').eq('tenant_id', tenant).order('created_at');
  expect(enrolments).toHaveLength(2);
  const [gone, held] = enrolments!.map((e) => e.student_id as string);
  await db.from('enrolment').update({ joined_on: '2010-04-01', left_on: '2012-05-31', status: 'left' }).eq('tenant_id', tenant);
  await db.from('student').update({ b_form_no: '35202-1234567-1' }).eq('id', gone!);
  await db.from('student').update({ b_form_no: '35202-7654321-1' }).eq('id', held!);
  const heldRow = (await db.from('student').select('gr_number, name_en').eq('id', held!).single()).data!;
  const goneRow = (await db.from('student').select('gr_number, name_en').eq('id', gone!).single()).data!;
  const bForm = async (id: string) => (await db.from('student').select('b_form_no, name_en, gr_number').eq('id', id).single()).data!;
  const worker = async () => {
    const r = await request.post('/api/internal/retention/run', { headers: { 'x-worker-secret': SECRET } });
    expect(r.status()).toBe(200);
  };

  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(SEED_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/login/);

  // Off by default: a dry run lists, and the nightly worker removes nothing.
  await page.goto('/settings/retention');
  await expect(page.getByTestId('policy-row')).toHaveCount(4);
  await expect(page.getByTestId('purge-state')).toHaveAttribute('data-enabled', 'off');
  await expect(page.getByTestId('prepare-list')).toHaveCount(0);
  await page.getByTestId('dry-run').click();
  await expect(page.getByTestId('retention-run').first()).toContainText('dry run');
  await worker();
  expect((await bForm(gone!)).b_form_no).toBe('35202-1234567-1');
  expect((await db.from('retention_purge_run').select('id').eq('tenant_id', tenant).eq('dry_run', false)).data).toHaveLength(0);

  // The school turns purging on, and puts one student on hold.
  await page.getByTestId('purge-switch').click();
  await page.getByTestId('confirm-action').click();
  await expect(page.getByTestId('purge-state')).toHaveAttribute('data-enabled', 'on');
  await page.getByTestId('hold-gr').fill(heldRow.gr_number);
  await page.getByTestId('hold-reason').fill('Fee dispute with the family');
  await page.getByTestId('hold-submit').click();
  await expect(page.getByTestId('hold-row')).toHaveCount(1);
  await expect(page.getByTestId('hold-row')).toContainText(heldRow.name_en);

  // A list is prepared. It says who would go and who is kept, and removes nothing.
  await page.getByTestId('prepare-list').click();
  await expect(page).toHaveURL(/\/settings\/retention\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('run-state')).toHaveAttribute('data-status', 'awaiting_approval');
  const goneLine = page.getByTestId('student-row').filter({ hasText: goneRow.name_en });
  const heldLine = page.getByTestId('student-row').filter({ hasText: heldRow.name_en });
  await expect(goneLine).toContainText('to remove');
  await expect(heldLine).toContainText('kept');
  await expect(heldLine).toContainText('on legal hold');
  await worker();
  expect((await bForm(gone!)).b_form_no).toBe('35202-1234567-1');

  // Approval needs the word typed.
  await page.getByTestId('approve-list').click();
  await expect(page.getByTestId('confirm-action')).toBeDisabled();
  await page.getByTestId('confirm-word-input').fill('PURGE');
  await page.getByTestId('confirm-action').click();
  await expect(page.getByTestId('run-state')).toHaveAttribute('data-status', 'running');

  // The nightly worker carries it out. The student on hold is untouched; so is the fee history
  // of both, which has entries from this year.
  const ledgerBefore = (await db.from('fee_ledger').select('id', { count: 'exact', head: true }).eq('tenant_id', tenant)).count;
  await worker();
  const after = await bForm(gone!);
  expect(after.b_form_no).toBeNull();
  // left in 2012 with no issued certificate: past the 10-year name period too
  expect(after.gr_number.startsWith('PSEUDO-')).toBe(true);
  expect(after.name_en.startsWith('PSEUDO-')).toBe(true);
  const kept = await bForm(held!);
  expect(kept.b_form_no).toBe('35202-7654321-1');
  expect(kept.gr_number).toBe(heldRow.gr_number);
  expect((await db.from('fee_ledger').select('id', { count: 'exact', head: true }).eq('tenant_id', tenant)).count).toBe(ledgerBefore);

  await page.reload();
  await expect(page.getByTestId('run-state')).toHaveAttribute('data-status', 'done');
  await expect(page.getByTestId('run-decisions')).toHaveCount(0);
});
