import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';

// Audit UX-07: the challan list on /fees/challans is found, sorted and paged, not cut at the
// latest 100. One student has 52 challans and another has one, so the list runs to two pages.

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const PASSWORD = 'e2e-test-password-123!';

test.describe('UX-07: the challan list', () => {
  test('pages, sorts and finds challans from the address', async ({ page }) => {
    test.setTimeout(120_000);
    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
    const runId = randomUUID().slice(0, 8);
    const email = `owner-${runId}@challan-list-e2e.test`;

    const { data: tenantId, error: provError } = await admin.rpc('provision_tenant', {
      p_slug: `challan-list-${runId}`,
      p_legal_name: `Challan List School ${runId}`,
      p_owner_email: email,
    });
    expect(provError).toBeNull();
    const tenant = tenantId as string;
    const { data: campus } = await admin.from('campus').select('id').eq('tenant_id', tenant).single();
    const { data: session } = await admin.from('academic_session').select('id').eq('tenant_id', tenant).single();
    const { data: classLevel } = await admin.from('class_level').select('id').eq('tenant_id', tenant).eq('code', '1').single();

    const { data: created, error: userError } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
    if (userError || !created.user) throw userError ?? new Error('owner creation failed');
    await admin.from('app_user').insert({ user_id: created.user.id, tenant_id: tenant, app_role: 'owner', full_name: 'List Owner' });
    await admin.from('user_campus').insert({ user_id: created.user.id, tenant_id: tenant, campus_id: campus!.id });

    const { data: section } = await admin
      .from('class_section')
      .insert({ tenant_id: tenant, campus_id: campus!.id, session_id: session!.id, class_level_id: classLevel!.id, name: 'A', capacity: 40 })
      .select('id')
      .single();

    const owner = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false } });
    await owner.auth.signInWithPassword({ email, password: PASSWORD });
    const enrol = async (name: string) => {
      const { data: studentId, error: e1 } = await owner.rpc('create_student', { p_campus_id: campus!.id, p_name_en: name, p_dob: '2014-03-10', p_gender: 'female' });
      expect(e1).toBeNull();
      const { data: enrolmentId, error: e2 } = await owner.rpc('enrol_student', { p_section_id: section!.id, p_student_id: studentId as string });
      expect(e2).toBeNull();
      return { studentId: studentId as string, enrolmentId: enrolmentId as string };
    };
    const ayesha = await enrol('Ayesha Pager');
    const bilal = await enrol('Bilal Finder');

    const base = { tenant_id: tenant, campus_id: campus!.id, session_id: session!.id };
    // PG-001 … PG-052: four months (January to April), thirteen challans in each, PKR 1,000 to 52,000.
    const rows = Array.from({ length: 52 }, (_, k) => {
      const i = k + 1;
      const month = ((i - 1) % 4) + 1;
      const day = Math.ceil(i / 4);
      return {
        ...base,
        enrolment_id: ayesha.enrolmentId,
        student_id: ayesha.studentId,
        billing_period: `2026-0${month}-${String(day).padStart(2, '0')}`,
        challan_no: `PG-${String(i).padStart(3, '0')}`,
        due_date: `2026-0${month}-20`,
        gross_paisa: i * 100_000,
        net_paisa: i * 100_000,
        status: 'unpaid',
      };
    });
    rows.push({
      ...base,
      enrolment_id: bilal.enrolmentId,
      student_id: bilal.studentId,
      billing_period: '2026-06-01',
      challan_no: 'FIND-1',
      due_date: '2026-06-10',
      gross_paisa: 999_900,
      net_paisa: 999_900,
      status: 'part_paid',
    });
    const { error: insertError } = await admin.from('fee_challan').insert(rows);
    expect(insertError).toBeNull();

    await page.goto('/login');
    await page.getByLabel('Email').fill(email);
    await page.fill('input[type="password"]', PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForURL('**/dashboard**');

    const range = page.getByTestId('pager-range');
    const firstRow = page.locator('[data-testid^="challan-row-"]').first();
    const allRows = page.locator('[data-testid^="challan-row-"]');

    // All 53 are there, fifty to a page.
    await page.goto('/fees/challans');
    await expect(range).toHaveText('Showing 1–50 of 53 challans · page 1 of 2');
    await expect(allRows).toHaveCount(50);
    await page.getByTestId('pager').getByRole('link', { name: 'Next' }).click();
    await expect(range).toHaveText('Showing 51–53 of 53 challans · page 2 of 2');
    await expect(allRows).toHaveCount(3);
    await expect(page).toHaveURL(/page=2/);

    // A page number past the end, from an old link, shows the last page rather than an empty one.
    await page.goto('/fees/challans?page=7');
    await expect(range).toHaveText('Showing 51–53 of 53 challans · page 2 of 2');
    await expect(allRows).toHaveCount(3);

    // Sorting by amount starts again from page one, largest first; a second click turns it round.
    await page.getByTestId('sort-net').click();
    await expect(page).toHaveURL(/sort=-net/);
    await expect(page).not.toHaveURL(/page=/);
    await expect(firstRow).toHaveAttribute('data-testid', 'challan-row-PG-052');
    await page.getByTestId('sort-net').click();
    await expect(page).toHaveURL(/sort=net/);
    await expect(firstRow).toHaveAttribute('data-testid', 'challan-row-PG-001');

    // Find by the student's name: one challan, and the order chosen is kept.
    await page.getByTestId('challan-search').fill('bilal');
    await page.getByTestId('challan-search').press('Enter');
    await expect(range).toHaveText('Showing 1–1 of 1 challan');
    await expect(page.getByTestId('challan-row-FIND-1')).toBeVisible();
    await expect(page).toHaveURL(/sort=net/);

    // Find by the start of a challan number.
    await page.getByTestId('challan-search').fill('PG-05');
    await page.getByTestId('challan-search').press('Enter');
    await expect(range).toHaveText('Showing 1–3 of 3 challans');
    await expect(firstRow).toHaveAttribute('data-testid', 'challan-row-PG-050');

    // A status applies as soon as it is picked; a month narrows to that month.
    await page.goto('/fees/challans');
    await page.getByTestId('challan-status').selectOption('part_paid');
    await expect(range).toHaveText('Showing 1–1 of 1 challan');
    await expect(page).toHaveURL(/status=part_paid/);
    await page.goto('/fees/challans?month=2026-02');
    await expect(range).toHaveText('Showing 1–13 of 13 challans');
    await expect(page.getByTestId('challan-row-PG-002')).toBeVisible();

    // Nothing matching says so, and Clear brings the whole list back.
    await page.goto('/fees/challans?month=2026-02&status=part_paid');
    await expect(page.getByTestId('challan-list-empty')).toHaveText('No challans match these filters.');
    await expect(page.getByTestId('pager')).toHaveCount(0);
    await page.getByTestId('challan-filters').getByRole('link', { name: 'Clear' }).click();
    await expect(range).toHaveText('Showing 1–50 of 53 challans · page 1 of 2');
  });
});
