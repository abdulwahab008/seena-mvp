import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs, userClient, HR_SEED_PASSWORD } from './support/hr-seed';

// Audit step 1.16: family privacy.
//   a parent's CNIC is for the office and leadership, not for every member of staff;
//   a parent the office blocked from a child cannot add the child again himself;
//   the audit log's payroll history is for the owner.

type Seed = Awaited<ReturnType<typeof seedHrTenant>>;

async function admit(s: Seed, name: string) {
  const owner = await userClient(s.owner.email);
  const { data: id, error } = await owner.rpc('create_student', { p_campus_id: s.campusId, p_name_en: name, p_dob: '2015-03-03', p_gender: 'male' });
  if (error) throw new Error(`create_student: ${error.message}`);
  const { data: student } = await s.db.from('student').select('id, gr_number').eq('id', id as string).single();
  return student as { id: string; gr_number: string };
}

async function must<T>(q: PromiseLike<{ data: T; error: { message: string } | null }>, what: string): Promise<NonNullable<T>> {
  const { data, error } = await q;
  if (error || data === null || data === undefined) throw new Error(`${what}: ${error?.message ?? 'no data'}`);
  return data as NonNullable<T>;
}

type SearchHit = { entity_type: string; match_field: string };

test('a parent CNIC is shown to and searched by the office, and kept from a class teacher', async ({ page, browser }) => {
  test.setTimeout(120000);
  const s = await seedHrTenant('family-privacy-cnic');
  const teacher = await s.mkUser('teacher', 'class_teacher');
  const kid = await admit(s, 'Privacy Kid');
  const CNIC = '35201-7654321-1';
  const father = await must(s.db.from('guardian').insert({ tenant_id: s.tenantId, name_en: 'Privacy Father', cnic: CNIC, phone_e164: '+923005557711' }).select('id').single(), 'guardian');
  await must(s.db.from('student_guardian').insert({ tenant_id: s.tenantId, student_id: kid.id, guardian_id: father.id, relationship: 'father', is_primary: true, receives_billing: true }).select('guardian_id').single(), 'link');

  // ── the owner: finds the student by the parent's CNIC, and sees it on the family list
  await signInAs(page, s.owner.email);
  await page.goto(`/students?by=cnic&q=${encodeURIComponent(CNIC)}`);
  await expect(page.getByTestId(`student-row-${kid.gr_number}`)).toBeVisible();
  await expect(page.getByLabel('Search by').locator('option', { hasText: 'Parent CNIC' })).toHaveCount(1);
  await page.goto('/students?by=cnic&q=35201-0000000-0');
  await expect(page.getByTestId(`student-row-${kid.gr_number}`)).toHaveCount(0);

  await page.goto('/students/families');
  await expect(page.getByRole('columnheader', { name: 'CNIC' })).toBeVisible();
  await expect(page.getByTestId('family-row').filter({ hasText: 'Privacy Father' })).toContainText(CNIC);
  await page.getByLabel('Search families').fill('3520176543211');
  await page.getByRole('main').getByRole('button', { name: 'Search' }).click();
  await expect(page.getByTestId('family-row')).toHaveCount(1);

  // ── a class teacher: not offered the search, sees no CNIC, and cannot get one by asking
  const ctx = await browser.newContext();
  const tp = await ctx.newPage();
  await signInAs(tp, teacher.email);
  await tp.goto('/students');
  await expect(tp.getByTestId(`student-row-${kid.gr_number}`)).toBeVisible();
  await expect(tp.getByLabel('Search by').locator('option', { hasText: 'Parent phone' })).toHaveCount(1);
  await expect(tp.getByLabel('Search by').locator('option', { hasText: 'Parent CNIC' })).toHaveCount(0);
  await tp.goto(`/students?by=cnic&q=${encodeURIComponent(CNIC)}`);
  await expect(tp.getByRole('heading', { name: 'Students', exact: true })).toBeVisible();
  await expect(tp.getByTestId(`student-row-${kid.gr_number}`)).toHaveCount(0);

  await tp.goto('/students/families');
  await expect(tp.getByText('CNIC numbers are shown to the school office and leadership only.')).toBeVisible();
  await expect(tp.getByRole('columnheader', { name: 'CNIC' })).toHaveCount(0);
  const row = tp.getByTestId('family-row').filter({ hasText: 'Privacy Father' });
  await expect(row).toBeVisible();
  await expect(row).not.toContainText('7654321');
  await tp.goto('/students/families?q=3520176543211');
  await expect(tp.getByTestId('family-row')).toHaveCount(0);
  await ctx.close();

  // ── the same, asked of the database directly with the teacher's own login
  const t = await userClient(teacher.email);
  expect((await t.from('guardian').select('cnic')).error).not.toBeNull();
  expect((await t.from('guardian').select('cnic_digits')).error).not.toBeNull();
  expect((await t.from('family_group').select('father_cnic')).error).not.toBeNull();
  const { data: names } = await t.from('guardian').select('name_en, phone_e164');
  expect(names).toEqual([{ name_en: 'Privacy Father', phone_e164: '+923005557711' }]);
  expect((await t.rpc('guardian_ids_by_cnic', { p_cnic: CNIC })).data).toEqual([]);
  expect((await t.rpc('family_group_identity')).data).toEqual([]);
  const { data: hits } = await t.rpc('global_search', { p_q: '3520176543211' });
  expect(((hits ?? []) as SearchHit[]).filter((h) => h.entity_type === 'guardian')).toEqual([]);

  const o = await userClient(s.owner.email);
  expect((await o.rpc('guardian_ids_by_cnic', { p_cnic: CNIC })).data).toEqual([father.id]);
  const { data: ownerHits } = await o.rpc('global_search', { p_q: '3520176543211' });
  expect(((ownerHits ?? []) as SearchHit[]).filter((h) => h.entity_type === 'guardian' && h.match_field === 'cnic')).toHaveLength(1);
});

test('a parent the office blocked from a child cannot add the child again', async ({ page, browser }) => {
  test.setTimeout(180000);
  const s = await seedHrTenant('family-privacy-block');
  const kidA = await admit(s, 'Block Kid A');
  const kidB = await admit(s, 'Block Kid B');
  const kidC = await admit(s, 'Block Kid C');

  const parentEmail = `parent-${s.runId}@family-privacy-block.test`;
  const { data: parentUser, error: pe } = await s.db.auth.admin.createUser({ email: parentEmail, password: HR_SEED_PASSWORD, email_confirm: true });
  if (pe || !parentUser.user) throw new Error(`parent: ${pe?.message}`);
  const father = await must(s.db.from('guardian').insert({ tenant_id: s.tenantId, name_en: 'Block Father', cnic: '35201-1111111-3', auth_user_id: parentUser.user.id }).select('id').single(), 'father');
  const mother = await must(s.db.from('guardian').insert({ tenant_id: s.tenantId, name_en: 'Block Mother', phone_e164: '+923005557722' }).select('id').single(), 'mother');
  const link = (student_id: string, guardian_id: string, extra: Record<string, unknown>) =>
    must(s.db.from('student_guardian').insert({ tenant_id: s.tenantId, student_id, guardian_id, ...extra }).select('guardian_id').single(), 'link');
  await link(kidA.id, father.id, { relationship: 'father', is_primary: true, receives_billing: true });
  await link(kidB.id, father.id, { relationship: 'father', is_primary: true, receives_billing: true });
  // Kid C: the father has a login but has not added this child yet.
  await link(kidC.id, father.id, { relationship: 'father', is_primary: true, receives_billing: true, portal_access: false });
  // The mother has no portal login yet.
  await link(kidA.id, mother.id, { relationship: 'mother' });

  // ── the office blocks the father from Kid B
  await signInAs(page, s.owner.email);
  await page.goto(`/students/${kidB.id}`);
  const stateB = page.getByTestId(`guardian-portal-state-${father.id}`);
  await expect(stateB).toHaveText('portal active');
  await page.getByTestId(`guardian-portal-toggle-${father.id}`).click();
  await page.getByTestId('confirm-action').click();
  await expect(stateB).toHaveText('portal blocked for this child');

  // "Not linked yet" reads as what it is, with both choices beside it.
  await page.goto(`/students/${kidC.id}`);
  await expect(page.getByTestId(`guardian-portal-state-${father.id}`)).toHaveText('not linked to this child yet');
  await expect(page.getByTestId(`guardian-portal-toggle-${father.id}`)).toHaveText('Allow portal access');
  await expect(page.getByTestId(`guardian-portal-block-${father.id}`)).toHaveText('Block portal access');

  // A parent with no login yet can be blocked before she ever signs in.
  await page.goto(`/students/${kidA.id}`);
  await expect(page.getByTestId(`guardian-portal-state-${mother.id}`)).toHaveCount(0);
  await page.getByTestId(`guardian-portal-toggle-${mother.id}`).click();
  await page.getByTestId('confirm-action').click();
  await expect(page.getByTestId(`guardian-portal-state-${mother.id}`)).toHaveText('portal blocked for this child');

  // ── the father tries to add Kid B back himself
  const ctx = await browser.newContext();
  const pp = await ctx.newPage();
  await signInAs(pp, parentEmail);
  await pp.goto('/portal/link-child');
  await expect(pp.getByRole('heading', { name: 'Add another child' })).toBeVisible();
  await pp.getByLabel("Child's GR number").fill(kidB.gr_number);
  await pp.getByLabel('Last 6 digits of your CNIC').fill('111113');
  await pp.getByRole('button', { name: 'Add child' }).click();
  await expect(pp.getByRole('alert').filter({ hasText: 'switched off portal access' })).toHaveText(
    'The school office has switched off portal access to this child for you. Please contact the office.',
  );
  const { data: stillOff } = await s.db.from('student_guardian').select('portal_access, portal_blocked_at').eq('student_id', kidB.id).eq('guardian_id', father.id).single();
  expect(stillOff!.portal_access).toBe(false);
  expect(stillOff!.portal_blocked_at).not.toBeNull();

  // Kid C was only "not linked yet": the same form adds him.
  await pp.getByLabel("Child's GR number").fill(kidC.gr_number);
  await pp.getByLabel('Last 6 digits of your CNIC').fill('111113');
  await pp.getByRole('button', { name: 'Add child' }).click();
  await expect(pp.getByText('Child added to your portal.')).toBeVisible();
  await ctx.close();

  // ── only the office switches Kid B back on
  await page.goto(`/students/${kidB.id}`);
  await expect(stateB).toHaveText('portal blocked for this child');
  await page.getByTestId(`guardian-portal-toggle-${father.id}`).click();
  await expect(stateB).toHaveText('portal active');
  const { data: backOn } = await s.db.from('student_guardian').select('portal_access, portal_blocked_at').eq('student_id', kidB.id).eq('guardian_id', father.id).single();
  expect(backOn).toEqual({ portal_access: true, portal_blocked_at: null });
});

test('the audit log keeps payroll history for the owner', async () => {
  const s = await seedHrTenant('family-privacy-audit');
  const principal = await s.mkUser('principal', 'principal');
  await admit(s, 'Audit Kid');
  // A change to a payroll table, made the way the owner makes it.
  const o = await userClient(s.owner.email);
  const { error: cfgError } = await o.from('payroll_config').upsert({ campus_id: s.campusId, tenant_id: s.tenantId, late_marks_per_absence: 5 });
  if (cfgError) throw new Error(`payroll_config: ${cfgError.message}`);

  const count = async (c: Awaited<ReturnType<typeof userClient>>, table: string) => {
    const { count: n, error } = await c.from('audit_log').select('id', { count: 'exact', head: true }).eq('table_name', table);
    if (error) throw new Error(`audit_log: ${error.message}`);
    return n ?? 0;
  };
  expect(await count(o, 'payroll_config')).toBeGreaterThan(0);
  const p = await userClient(principal.email);
  expect(await count(p, 'payroll_config')).toBe(0);
  expect(await count(p, 'student')).toBeGreaterThan(0);
});
