import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { seedHrTenant, signInAs, userClient } from './support/hr-seed';
import { seedFeesTenant, SEED_PASSWORD } from './support/fees-seed';
import { todayPk } from './support/today';

// Audit fixes HR-12, HR-08, HR-23 and HR-18, seen from the screens.

test('leave is given by the nightly job, carries over only up to the limit, and its entries cannot be edited', async ({ page }) => {
  test.setTimeout(150000);
  const { db, tenantId, mkUser, owner } = await seedHrTenant('leave-year-e2e');
  const first = await mkUser('teacher', 'subject_teacher', { staff: {} });
  const owner$ = await userClient(owner.email);
  const init = await owner$.rpc('initialize_school_leave_policies');
  expect(init.error).toBeNull();

  // The owner lets three casual days carry over.
  await signInAs(page, owner.email);
  await page.goto('/leave');
  await page.getByRole('button', { name: /Leave types & quotas/i }).click();
  await expect(page.getByTestId('leave-year-rule')).toContainText('unused days lapse');
  await expect(page.getByTestId('carry-rule-CASUAL')).toContainText('Unused days lapse on 31 December');
  await page.locator('tr:has-text("CASUAL")').getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByTestId('policy-carry').fill('3');
  await page.getByRole('button', { name: 'Update Policy' }).click();
  await expect(page.getByTestId('carry-rule-CASUAL')).toContainText('Up to 3 unused days carry into the next year');
  const { data: casual } = await db.from('leave_type').select('id, carry_forward_cap_days').eq('tenant_id', tenantId).eq('code', 'CASUAL').single();
  expect(Number(casual!.carry_forward_cap_days)).toBe(3);

  // The first teacher already has this year's leave, each entry marked with its year.
  const year = todayPk().slice(0, 4);
  const { data: firstRows } = await db.from('leave_ledger').select('entry_type, days, period_key').eq('staff_id', first.staffId!);
  expect(firstRows).toHaveLength(3);
  expect(firstRows!.every((r) => r.entry_type === 'grant' && r.period_key === year)).toBe(true);

  // Someone hired afterwards has nothing until the school's leave run reaches them; then they have
  // the same. (The nightly job runs this for every school; here the owner's "set up standard leave"
  // runs the same rule for this school only, so other tests' schools are left alone.)
  const second = await mkUser('newhire', 'subject_teacher', { staff: {} });
  const before = await db.from('leave_ledger').select('id', { count: 'exact', head: true }).eq('staff_id', second.staffId!);
  expect(before.count).toBe(0);
  const run = await owner$.rpc('initialize_school_leave_policies');
  expect(run.error).toBeNull();
  expect((run.data as { grants_written: number }).grants_written).toBe(3);
  const after = await db.from('leave_ledger').select('id', { count: 'exact', head: true }).eq('staff_id', second.staffId!);
  expect(after.count).toBe(3);
  const again = await owner$.rpc('initialize_school_leave_policies');
  expect((again.data as { grants_written: number }).grants_written).toBe(0);

  // Not even the service key can rewrite or remove an entry.
  const edit = await db.from('leave_ledger').update({ days: 99 }).eq('staff_id', first.staffId!);
  expect(edit.error?.message).toContain('LEAVE_LEDGER_APPEND_ONLY');
  const remove = await db.from('leave_ledger').delete().eq('staff_id', first.staffId!);
  expect(remove.error?.message).toContain('LEAVE_LEDGER_APPEND_ONLY');
  // A signed-in user cannot run the all-schools job.
  const direct = await owner$.rpc('leave_year_run');
  expect(direct.error).not.toBeNull();
});

test('the report builder shows who owes what by class, hides personal data on screen, and the register download is recorded', async ({ page }) => {
  test.setTimeout(180000);
  const { db, email, tenant } = await seedFeesTenant(2, 'balances-e2e');
  const { data: students } = await db.from('student').select('id, gr_number, name_en').eq('tenant_id', tenant).order('gr_number');
  const { data: guardian } = await db
    .from('guardian')
    .insert({ tenant_id: tenant, name_en: 'Guardian One', cnic: '35202-7654321-1', phone_e164: '+923007654321' })
    .select('id')
    .single();
  await db.from('student_guardian').insert({ tenant_id: tenant, student_id: students![0]!.id, guardian_id: guardian!.id, relationship: 'father', is_primary: true, receives_billing: true });

  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(SEED_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/login/);

  // One click: every enrolled student with a balance due, with the class.
  await page.goto('/reports/builder');
  await page.getByTestId('quick-balances').click();
  const grid = page.getByTestId('report-grid');
  await expect(grid).toBeVisible();
  await expect(grid.locator('thead')).toContainText('Class');
  await expect(grid.locator('thead')).toContainText('Balance due (PKR)');
  await expect(grid.locator('tbody tr')).toHaveCount(2);
  await expect(grid.locator('tbody tr').first()).toContainText(students![0]!.gr_number);
  await expect(grid.locator('tbody tr').first()).toContainText('8,500');

  // A list with the guardian's phone: on screen the number is hidden and the screen says why.
  await page.locator('#dataset').selectOption('ds_student_enrolment');
  const picker = page.getByTestId('column-picker');
  await picker.getByLabel('Student name', { exact: true }).check();
  await picker.getByLabel('Guardian phone').check();
  await page.getByTestId('preview').click();
  await expect(page.getByTestId('preview-notice')).toContainText('Personal data is hidden on screen (Guardian phone)');
  await expect(grid).toContainText('••••');
  await expect(grid).not.toContainText('923007654321');

  // The admission register leaves as a file only with a reason, and the download is recorded.
  await page.goto('/students/admission-register');
  await page.getByTestId('register-csv-reason').fill('Annual return to the education board');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('register-csv').click()]);
  const file = await readFile((await download.path())!, 'utf8');
  expect(file).toContain('GR number');
  expect(file).toContain(students![0]!.name_en);
  const { data: audit } = await db.from('report_audit').select('report_key, destination, contains_pii, reason, row_count').eq('tenant_id', tenant);
  expect(audit).toEqual([{ report_key: 'admission_register', destination: 'csv', contains_pii: true, reason: 'Annual return to the education board', row_count: 2 }]);

  // A plain link, or a request without a reason, gets no file and writes nothing.
  const plain = await page.request.get('/students/admission-register/csv');
  expect(plain.status()).toBe(405);
  const noReason = await page.request.post('/students/admission-register/csv', { form: { reason: 'too short' } });
  expect(noReason.status()).toBe(400);
  const { count } = await db.from('report_audit').select('id', { count: 'exact', head: true }).eq('tenant_id', tenant);
  expect(count).toBe(1);
});

test('a bus seat that is free today but taken from a later date is not given away', async ({ page }) => {
  test.setTimeout(150000);
  const { db, owner$, email, tenant, campusId } = await seedFeesTenant(3, 'seats-e2e');
  const rpc = async <T,>(p: PromiseLike<{ data: T; error: { message: string } | null }>) => {
    const r = await p;
    expect(r.error).toBeNull();
    return r.data;
  };
  const today = todayPk();
  const monthStart = `${today.slice(0, 7)}-01`;
  const later = new Date(`${monthStart}T00:00:00Z`);
  later.setUTCMonth(later.getUTCMonth() + 3);
  const laterStart = later.toISOString().slice(0, 10);

  const route = await rpc(owner$.rpc('save_transport_route', { p_campus_id: campusId, p_code: 'R-02', p_name: 'Short Route', p_shift: 'morning' }));
  const slab = await rpc(owner$.rpc('save_fare_slab', { p_campus_id: campusId, p_code: 'ZONE-A', p_name: 'Zone A', p_monthly_amount_paisa: 300000, p_effective_from: '2026-01-01' }));
  const stop = await rpc(owner$.rpc('add_transport_stop', { p_route_id: route as string, p_name: 'Gate One', p_pickup_time: '06:45', p_drop_time: '14:10', p_fare_slab_id: slab as string }));
  const van = await rpc(owner$.rpc('save_transport_vehicle', { p_campus_id: campusId, p_reg_no: 'VAN-2', p_seat_capacity: 2 }));
  for (const t of ['fitness', 'insurance', 'token_tax']) {
    await rpc(owner$.rpc('add_vehicle_document', { p_vehicle_id: van as string, p_doc_type: t, p_expires_on: '2031-01-01' }));
  }
  const driver = await rpc(owner$.rpc('save_transport_crew', { p_campus_id: campusId, p_full_name: 'Aslam', p_cnic: '35202-1234567-1', p_crew_role: 'driver', p_licence_no: 'L1', p_licence_class: 'HTV', p_licence_expires_on: '2031-01-01', p_police_verified_on: '2026-01-01' }));
  await rpc(owner$.rpc('assign_transport_trip', { p_route_id: route as string, p_vehicle_id: van as string, p_driver_id: driver as string, p_from: '2026-01-01' }));

  const { data: students } = await db.from('student').select('id, gr_number').eq('tenant_id', tenant).order('gr_number');
  expect(students).toHaveLength(3);
  // One rider now, a second booked to start in three months: the 2-seat van is full from then.
  await rpc(owner$.rpc('allocate_transport', { p_student_id: students![0]!.id, p_pickup_stop: stop as string, p_drop_stop: stop as string, p_from: monthStart }));
  await rpc(owner$.rpc('allocate_transport', { p_student_id: students![1]!.id, p_pickup_stop: stop as string, p_drop_stop: stop as string, p_from: laterStart }));

  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(SEED_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/login/);

  await page.goto('/transport/allocations');
  const form = page.getByTestId('allocate-form');
  await form.getByLabel(/GR number/).fill(students![2]!.gr_number);
  await form.getByLabel(/Pickup stop/).selectOption({ index: 1 });
  await form.getByLabel(/Starts on/).fill(today);
  await page.getByTestId('allocate-form-submit').click();
  await expect(page.getByTestId('allocate-form-error')).toContainText('the route is full from');
  await expect(page.getByTestId('allocate-form-error')).toContainText('2/2');
  const { count } = await db.from('transport_allocation').select('id', { count: 'exact', head: true }).eq('student_id', students![2]!.id);
  expect(count).toBe(0);
});
