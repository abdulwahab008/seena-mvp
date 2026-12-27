import { test, expect } from '@playwright/test';
import { pageReady } from './support/ready';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { pkNow } from './support/pk-time';

// Audit fixes UX-03 and UX-12: the everyday screens open with the work already
// loaded, and the cash counter can be run from the keyboard (or a barcode
// scanner, which types the number and presses Enter).

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const BILLING_PERIOD = pkNow().toISOString().slice(0, 7);

async function seedSchool() {
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const runId = randomUUID().slice(0, 8);
  const email = `owner-${runId}@quick-paths-e2e.test`;
  const password = 'e2e-test-password-123!';

  const { data: tenantId, error: e1 } = await admin.rpc('provision_tenant', {
    p_slug: `quick-paths-e2e-${runId}`,
    p_legal_name: `Quick Paths E2E School ${runId}`,
    p_owner_email: email,
  });
  if (e1) throw e1;
  const { data: created, error: e2 } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (e2 || !created.user) throw e2 ?? new Error('user creation failed');
  const { error: e3 } = await admin
    .from('app_user')
    .insert({ user_id: created.user.id, tenant_id: tenantId as string, app_role: 'owner', full_name: 'E2E Owner' });
  if (e3) throw e3;

  const { data: campus } = await admin.from('campus').select('id').eq('tenant_id', tenantId as string).single();
  // The register is refused on a weekly off day, so this school works all seven: the test passes whatever day it runs.
  await admin.from('campus').update({ working_days: [1, 2, 3, 4, 5, 6, 7] }).eq('id', campus!.id);
  const { data: session } = await admin.from('academic_session').select('id').eq('tenant_id', tenantId as string).single();
  const { data: classLevel } = await admin
    .from('class_level')
    .select('id')
    .eq('tenant_id', tenantId as string)
    .eq('code', '1')
    .single();

  // Two sections, so a link that names the second one proves the link is read
  // (the register would otherwise fall back to the first).
  const { data: sections, error: e4 } = await admin
    .from('class_section')
    .insert(
      ['A', 'B'].map((name) => ({
        tenant_id: tenantId as string,
        campus_id: campus!.id,
        session_id: session!.id,
        class_level_id: classLevel!.id,
        name,
        capacity: 5,
      })),
    )
    .select('id, name');
  if (e4) throw e4;
  const sectionB = sections!.find((s) => s.name === 'B')!.id;

  const { data: tuition, error: e5 } = await admin
    .from('fee_head')
    .insert({
      tenant_id: tenantId as string,
      code: 'TUITION',
      name_en: 'Tuition Fee',
      name_ur: 'فیس تعلیم',
      is_mandatory: true,
      default_frequency: 'monthly',
    })
    .select('id')
    .single();
  if (e5) throw e5;
  const { data: structure, error: e6 } = await admin
    .from('fee_structure')
    .insert({
      tenant_id: tenantId as string,
      campus_id: campus!.id,
      session_id: session!.id,
      status: 'published',
      published_at: new Date().toISOString(),
    })
    .select('id')
    .single();
  if (e6) throw e6;
  const { error: e7 } = await admin.from('fee_structure_line').insert({
    structure_id: structure!.id,
    class_id: classLevel!.id,
    fee_head_id: tuition!.id,
    amount_paisa: 500000,
    frequency: 'monthly',
  });
  if (e7) throw e7;

  const { error: e8 } = await admin.from('attendance_policy').insert({
    tenant_id: tenantId as string,
    campus_id: campus!.id,
    session_id: session!.id,
    start_time: '08:00',
    late_threshold_minutes: 15,
    lock_window_hours: 24,
  });
  if (e8) throw e8;

  return { email, password, sectionB, tenantId: tenantId as string, campusId: campus!.id as string, classLevelId: classLevel!.id as string };
}

test('the register opens loaded from a link, and the cash counter runs from search with the Enter key alone', async ({ page }) => {
  const { email, password, sectionB } = await seedSchool();

  await page.goto('/login');
  await pageReady(page);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.goto('/students?admit=1');
  await pageReady(page);
  await page.getByTestId('student-gender-trigger').click();
  await page.getByRole('option', { name: 'Male', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Quick Path Child');
  await page.getByLabel('Date of birth').fill('2015-04-12');
  await page.getByTestId('student-section-trigger').click();
  await page.getByRole('option', { name: 'Class 1 B', exact: true }).click();
  await page.getByRole('button', { name: 'Admit student' }).click();
  await expect(page).toHaveURL(/\/students\/[0-9a-f-]+$/);

  // ── The register: a link that names the section opens it already loaded ──
  await page.goto(`/attendance/register?section=${sectionB}`);
  const rows = page.locator('[data-testid^="register-row-"]');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Quick Path Child');

  // ── The counter ─────────────────────────────────────────────────────────
  await page.goto('/fees/challans');
  await pageReady(page);
  await page.getByTestId('challan-period-input').fill(BILLING_PERIOD);
  await page.getByTestId('generate-button').click();
  await expect(page.getByText('Challans generated.')).toBeVisible();
  const challanNo = (await page.locator('[data-testid^="challan-row-"]').first().getAttribute('data-testid'))!.replace(
    'challan-row-',
    '',
  );

  await page.goto('/fees/counter');
  await pageReady(page);
  // The challan box is ready for typing as soon as the page opens.
  await expect(page.getByTestId('counter-challan-no-input')).toBeFocused();
  await page.getByLabel('Counter name').fill('Front desk');
  await page.getByTestId('create-counter').click();
  await expect(page.getByText('Counter added.')).toBeVisible();
  await page.getByTestId('open-counter').click();
  await expect(page.getByText('Counter opened.')).toBeVisible();

  // Search for the challan number: Enter opens the counter with it looked up.
  await page.getByTestId('global-search-trigger').click();
  await page.getByTestId('global-search-input').fill(challanNo);
  await expect(page.getByTestId(`global-search-result-${challanNo}`)).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/fees/counter\\?challan=${challanNo}$`));
  const lookupResult = page.getByTestId('counter-lookup-result');
  await expect(lookupResult).toContainText('Quick Path Child');
  await expect(lookupResult).toContainText('Still due PKR 5,000');

  // From here no mouse: the amount is selected, Enter collects, Enter prints.
  const amount = page.getByTestId('counter-amount-input');
  await expect(amount).toHaveValue('5000');
  await expect(amount).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Payment collected.')).toBeVisible();
  await expect(page.getByTestId('counter-print-button')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('counter-print-result')).toContainText('Quick Path Child');
  // …and the cursor is back in the challan box for the next family.
  await expect(page.getByTestId('counter-challan-no-input')).toBeFocused();

  // Typing a challan number and pressing Enter looks it up (a barcode scanner does exactly this).
  await page.getByTestId('counter-challan-no-input').fill(challanNo);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('counter-lookup-result')).toContainText('Still due PKR 0');
});

test('the search box names the right shortcut key and opens a page with Enter', async ({ page }) => {
  const { email, password } = await seedSchool();
  await page.goto('/login');
  await pageReady(page);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  const mac = await page.evaluate(() => /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent));
  await expect(page.getByTestId('global-search-trigger')).toContainText(mac ? '⌘K' : 'Ctrl K');

  // Arrow keys move through page results too: the second page listed can be reached and opened
  // without the mouse.
  await page.getByTestId('global-search-trigger').click();
  await page.getByTestId('global-search-input').fill('fee');
  const pageRows = page.getByTestId('global-search-pages').locator('[data-testid^="global-search-page-"]');
  await expect(pageRows.nth(1)).toBeVisible();
  const second = (await pageRows.nth(1).getAttribute('data-testid'))!.replace('global-search-page-', '');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`${second.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));

  // A job is found by the words people use for it, not only by the page's name.
  await page.getByTestId('global-search-trigger').click();
  await page.getByTestId('global-search-input').fill('collect');
  await expect(page.getByTestId('global-search-page-/fees/counter')).toContainText('Take a fee payment');
  await page.getByTestId('global-search-input').fill('absent');
  await expect(page.getByTestId('global-search-page-/attendance/register')).toContainText("Mark today's attendance");
});

// Audit fix UX-03, second part: the leave form and the challan generator open on what a link names.
test('the leave form and the challan generator open pre-filled from a link', async ({ page }) => {
  const { email, password, sectionB, tenantId, campusId, classLevelId } = await seedSchool();
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const { data: staff, error } = await admin
    .from('staff')
    .insert([
      { tenant_id: tenantId, campus_id: campusId, employee_code: 'QP-01', cnic: '11101-0000001-1', full_name: 'Aisha Quick', gender: 'female' },
      { tenant_id: tenantId, campus_id: campusId, employee_code: 'QP-02', cnic: '11102-0000002-1', full_name: 'Bilal Quick', gender: 'male' },
    ])
    .select('id, full_name');
  if (error) throw error;
  const bilal = staff!.find((x) => x.full_name === 'Bilal Quick')!.id;
  const today = pkNow().toISOString().slice(0, 10);
  const tomorrow = new Date(pkNow().getTime() + 86_400_000).toISOString().slice(0, 10);

  await page.goto('/login');
  await pageReady(page);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  // A link that names the person and the day: nothing is left to choose but the leave type.
  await page.goto(`/leave?staff=${bilal}&from=${today}`);
  await expect(page.locator('#staff-select')).toContainText('Bilal Quick');
  await expect(page.getByTestId('leave-from-date')).toHaveValue(today);
  await expect(page.getByTestId('leave-to-date')).toHaveValue(today);
  // One press for the other common day; To follows From.
  await page.getByTestId('leave-tomorrow').click();
  await expect(page.getByTestId('leave-from-date')).toHaveValue(tomorrow);
  await expect(page.getByTestId('leave-to-date')).toHaveValue(tomorrow);

  // The staff page carries that link.
  await page.goto(`/staff/${bilal}`);
  await page.getByTestId('staff-record-leave').click();
  await expect(page).toHaveURL(new RegExp(`/leave\\?staff=${bilal}$`));
  await expect(page.locator('#staff-select')).toContainText('Bilal Quick');

  // A date that is not a date, and a person who is not on the staff, are ignored.
  await page.goto(`/leave?staff=${randomUUID()}&from=tomorrow`);
  await expect(page.locator('#staff-select')).toContainText('Aisha Quick');
  await expect(page.getByTestId('leave-from-date')).toHaveValue('');

  // The challan generator on one class and section.
  await page.goto(`/fees/challans?class=${classLevelId}&section=${sectionB}`);
  await expect(page.getByTestId('challan-class-select')).toHaveValue(classLevelId);
  await expect(page.getByTestId('challan-section-select')).toHaveValue(sectionB);
  await page.goto(`/fees/challans?class=${randomUUID()}`);
  await expect(page.getByTestId('challan-class-select')).toHaveValue('');
});
