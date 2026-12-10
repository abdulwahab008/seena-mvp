import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';
import { seedLibraryTenant, signInAs as signInToLibrary } from './support/library-seed';

// Audit step 1.17: the database API hands back 1,000 rows for one request and says nothing about
// the rest. Screens that read a whole list and added it up were right in a small school and quietly
// wrong in a larger one. Each test here builds a list longer than 1,000 rows and checks the screen
// still has all of it.

const pad = (n: number, width = 4) => String(n).padStart(width, '0');

test('the monthly staff attendance report adds up every mark, not the first 1,000', async ({ page }) => {
  test.setTimeout(180000);
  const s = await seedHrTenant('rowcap-staff');

  // 45 staff marked on 24 days of last month: 1,080 marks.
  const STAFF = 45;
  const DAYS = 24;
  const now = new Date();
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const month = first.toISOString().slice(0, 7);

  const { data: staff, error: staffError } = await s.db
    .from('staff')
    .insert(
      Array.from({ length: STAFF }, (_, i) => ({
        tenant_id: s.tenantId,
        campus_id: s.campusId,
        employee_code: `RC-${s.runId}-${pad(i + 1, 2)}`,
        cnic: `42201-${pad(1000000 + i, 7)}-${i % 10}`,
        gender: 'female',
        contract_type: 'permanent',
        doj: '2020-01-01',
        full_name: `Rowcap Teacher ${pad(i + 1, 2)}`,
      })),
    )
    .select('id, full_name');
  if (staffError) throw new Error(`staff: ${staffError.message}`);
  expect(staff).toHaveLength(STAFF);

  // The last teacher is absent every day; everyone else is present.
  const absentee = staff!.find((x) => x.full_name === `Rowcap Teacher ${pad(STAFF, 2)}`)!;
  const marks = staff!.flatMap((x) =>
    Array.from({ length: DAYS }, (_, d) => ({
      tenant_id: s.tenantId,
      campus_id: s.campusId,
      staff_id: x.id,
      att_date: `${month}-${pad(d + 1, 2)}`,
      status: x.id === absentee.id ? 'absent' : 'present',
    })),
  );
  expect(marks.length).toBeGreaterThan(1000);
  for (let at = 0; at < marks.length; at += 500) {
    const { error } = await s.db.from('staff_attendance').insert(marks.slice(at, at + 500));
    if (error) throw new Error(`staff_attendance: ${error.message}`);
  }

  await signInAs(page, s.owner.email);
  await page.goto(`/staff/reports/attendance?month=${month}`);

  const rows = page.getByTestId('attendance-report-row');
  await expect(rows).toHaveCount(STAFF);
  // Every person has all 24 of their days, whichever page of the answer the marks arrived on.
  for (const name of ['Rowcap Teacher 01', 'Rowcap Teacher 23', 'Rowcap Teacher 44']) {
    await expect(rows.filter({ hasText: name }).getByRole('cell').nth(1)).toHaveText(String(DAYS));
  }
  await expect(rows.filter({ hasText: absentee.full_name }).getByRole('cell').nth(4)).toHaveText(String(DAYS));
  // Present, late, half day, absent, on leave.
  const totals = page.locator('tfoot').getByRole('cell');
  await expect(totals.nth(1)).toHaveText(String((STAFF - 1) * DAYS));
  await expect(totals.nth(4)).toHaveText(String(DAYS));
});

test('a library stock audit compares against the whole register, not the first 1,000 copies', async ({ page }) => {
  test.setTimeout(180000);
  const seed = await seedLibraryTenant('rowcap-library');
  const COPIES = 1205;
  const { data: title } = await seed.db.from('library_title').insert({ tenant_id: seed.tenant, title: 'Rowcap Reader' }).select('id').single();
  const copies = Array.from({ length: COPIES }, (_, i) => ({
    tenant_id: seed.tenant,
    campus_id: seed.campusId,
    title_id: title!.id,
    accession_no: `RC-ACC-${pad(i + 1)}`,
    barcode: `RC-${pad(i + 1)}`,
    status: 'available' as const,
  }));
  for (let at = 0; at < copies.length; at += 500) {
    const { error } = await seed.db.from('library_copy').insert(copies.slice(at, at + 500));
    if (error) throw new Error(`library_copy: ${error.message}`);
  }
  const librarian = await seed.mk('librarian', 'librarian');
  await signInToLibrary(page, librarian.email);

  // Every copy is on the shelf and scanned. Before, the 205 the register read never reached came
  // back as "unknown codes", as if they were not the library's books at all.
  await page.goto('/library/stock-audit');
  await page.getByLabel('Scanned barcodes').fill([...copies.map((c) => c.barcode), 'NOPE-9'].join('\n'));
  await page.getByRole('button', { name: 'Compare with register' }).click();
  await expect(page.getByTestId('audit-summary')).toContainText(`${COPIES} on the shelf as expected · 0 missing · 0 out on the register · 1 unknown codes`, { timeout: 60000 });

  // And with only two scanned, every other copy is missing: 1,203 of them, not 998.
  await page.getByLabel('Scanned barcodes').fill(`RC-${pad(1)}\nRC-${pad(COPIES)}`);
  await page.getByRole('button', { name: 'Compare with register' }).click();
  await expect(page.getByTestId('audit-summary')).toContainText(`2 on the shelf as expected · ${COPIES - 2} missing · 0 out on the register · 0 unknown codes`, { timeout: 60000 });
});

test('the Outbox figures count every message, not the first 1,000', async ({ page }) => {
  test.setTimeout(180000);
  const s = await seedHrTenant('rowcap-outbox');
  const DELIVERED = 1100;
  const FAILED = 50;
  const messages = Array.from({ length: DELIVERED + FAILED }, (_, i) => ({
    tenant_id: s.tenantId,
    campus_id: s.campusId,
    recipient_phone: `+92300${pad(1000000 + i, 7)}`,
    body: `Rowcap notice ${i + 1}`,
    status: i < DELIVERED ? 'delivered' : 'failed',
  }));
  for (let at = 0; at < messages.length; at += 500) {
    const { error } = await s.db.from('message').insert(messages.slice(at, at + 500));
    if (error) throw new Error(`message: ${error.message}`);
  }

  await signInAs(page, s.owner.email);
  await page.goto('/communication/outbox');
  const figure = (label: string) => page.locator('div.rounded-lg', { has: page.getByText(label, { exact: true }) }).locator('p').first();
  await expect(figure('Delivered')).toHaveText(String(DELIVERED));
  await expect(figure('Failed')).toHaveText(String(FAILED));
  await expect(figure('Queued')).toHaveText('0');
});
