import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { seedFeesTenant, SEED_PASSWORD } from './support/fees-seed';

// FR-S11: the owner reads the trail, filters it, and exporting it is audited.

test('the owner filters the audit trail; exporting it writes a further audit row', async ({ page }) => {
  test.setTimeout(90000);
  const { db, owner$, email, tenant } = await seedFeesTenant(0, 'audit-e2e');
  const { data: me } = await owner$.auth.getUser();

  const { error: pii } = await owner$.rpc('record_report_run', { p_report_key: 'student_list', p_dataset_key: 'students', p_columns: ['gr_number', 'guardian_cnic'], p_filters: {}, p_row_count: 12, p_reason: 'Board registration forms for class 9', p_destination: 'xlsx' });
  expect(pii).toBeNull();
  const { error: noReason } = await owner$.rpc('record_report_run', { p_report_key: 'student_list', p_dataset_key: 'students', p_columns: ['guardian_cnic'], p_filters: {}, p_row_count: 1, p_reason: 'short', p_destination: 'xlsx' });
  expect(noReason?.message).toContain('REASON_REQUIRED_FOR_PII_EXPORT');
  await owner$.rpc('record_report_run', { p_report_key: 'fee_summary', p_dataset_key: 'fees', p_columns: ['net_paisa'], p_filters: {}, p_row_count: 5, p_destination: 'screen' });

  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(SEED_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.goto('/reports/audit');
  await expect(page.getByTestId('audit-row')).toHaveCount(2);
  await expect(page.getByTestId('audit-table')).toContainText('Board registration forms for class 9');

  await page.goto(`/reports/audit?user=${me.user!.id}`);
  await expect(page.getByTestId('audit-row')).toHaveCount(2);

  const res = await page.request.get(`/api/reports/audit/export?user=${me.user!.id}`);
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toContain('text/csv');
  const body = await res.text();
  expect(body).toContain('student_list');
  expect(body.split('\r\n').filter(Boolean).length).toBeGreaterThanOrEqual(3);

  const { count } = await db.from('report_audit').select('id', { count: 'exact', head: true }).eq('tenant_id', tenant).eq('report_key', 'report_audit');
  expect(count).toBe(1);
});

// Audit UX-07: the trail is paged and sorted, and a person is picked by name, not by user id.
test('the audit trail pages, sorts and filters by a person picked by name', async ({ page }) => {
  test.setTimeout(120000);
  const { db, owner$, email, tenant } = await seedFeesTenant(0, 'audit-list-e2e');

  const runs = await Promise.all(
    Array.from({ length: 54 }, (_, i) =>
      owner$.rpc('record_report_run', { p_report_key: 'fee_summary', p_dataset_key: 'fees', p_columns: ['net_paisa'], p_filters: {}, p_row_count: i + 1, p_destination: 'screen' }),
    ),
  );
  expect(runs.filter((r) => r.error)).toEqual([]);

  // A second member of staff with one run of 999 rows.
  const clerkEmail = `clerk-${email}`;
  const { data: clerk } = await db.auth.admin.createUser({ email: clerkEmail, password: SEED_PASSWORD, email_confirm: true });
  await db.from('app_user').insert({ user_id: clerk.user!.id, tenant_id: tenant, app_role: 'accountant', full_name: 'Audit Accountant' });
  const clerk$ = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321', process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  await clerk$.auth.signInWithPassword({ email: clerkEmail, password: SEED_PASSWORD });
  const { error: clerkRun } = await clerk$.rpc('record_report_run', { p_report_key: 'daily_collection', p_dataset_key: 'fees', p_columns: ['net_paisa'], p_filters: {}, p_row_count: 999, p_destination: 'screen' });
  expect(clerkRun).toBeNull();

  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(SEED_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  const range = page.getByTestId('pager-range');
  await page.goto('/reports/audit');
  await expect(range).toHaveText('Showing 1–50 of 55 report runs · page 1 of 2');
  await expect(page.getByTestId('audit-row')).toHaveCount(50);
  await page.getByTestId('pager').getByRole('link', { name: 'Next' }).click();
  await expect(range).toHaveText('Showing 51–55 of 55 report runs · page 2 of 2');

  // Most rows first: the accountant's run of 999 heads the list, back on page one.
  await page.getByTestId('sort-rows').click();
  await expect(page).toHaveURL(/sort=-rows/);
  await expect(page).not.toHaveURL(/page=/);
  await expect(page.getByTestId('audit-row').first()).toContainText('Audit Accountant');
  await expect(page.getByTestId('audit-row').first()).toContainText('999');

  // The person is picked by name; the list follows at once and keeps its order.
  await page.getByTestId('audit-user').selectOption({ label: 'Audit Accountant' });
  await expect(page).toHaveURL(new RegExp(`user=${clerk.user!.id}`));
  await expect(page).toHaveURL(/sort=-rows/);
  await expect(range).toHaveText('Showing 1–1 of 1 report run');
  await expect(page.getByTestId('export-audit')).toHaveAttribute('href', `/api/reports/audit/export?user=${clerk.user!.id}`);

  // A user id that is not one shows the whole trail rather than an error.
  await page.goto('/reports/audit?user=not-an-id');
  await expect(page.getByText('You do not have access to the audit trail.')).toHaveCount(0);
  await expect(range).toHaveText('Showing 1–50 of 55 report runs · page 1 of 2');
});
