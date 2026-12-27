import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';

test('the owner sends a teacher with no login to Staff for one, and gives a class its subject teachers in one go', async ({ page }) => {
  const { db, tenantId, campusId, mkUser, owner, runId } = await seedHrTenant('teach-assign');
  const sana = await mkUser('sana', 'subject_teacher', { staff: {} });
  const bilal = await mkUser('bilal', 'subject_teacher', { staff: {} });
  const { error: e1 } = await db.from('staff').insert({ tenant_id: tenantId, campus_id: campusId, employee_code: `NL-${runId}`, cnic: '42101-9876543-1', gender: 'female', full_name: 'Ayesha Khan', doj: '2020-01-01' });
  if (e1) throw new Error(e1.message);
  // An accountant without a login is invited from their profile, not listed with teachers.
  await db.from('staff').insert({ tenant_id: tenantId, campus_id: campusId, employee_code: `AC-${runId}`, cnic: '42101-9876543-2', gender: 'male', full_name: 'Accounts Person', doj: '2020-01-01', login_role: 'accountant' });
  const { data: session } = await db.from('academic_session').select('id').eq('tenant_id', tenantId).limit(1).single();
  const { data: level } = await db.from('class_level').select('id').eq('tenant_id', tenantId).eq('code', '5').single();
  const { data: sections, error: e2 } = await db
    .from('class_section')
    .insert([
      { tenant_id: tenantId, campus_id: campusId, session_id: session!.id, class_level_id: level!.id, name: 'A', capacity: 40 },
      { tenant_id: tenantId, campus_id: campusId, session_id: session!.id, class_level_id: level!.id, name: 'B', capacity: 40 },
    ])
    .select('id, name')
    .order('name');
  if (e2) throw new Error(e2.message);
  const [a, b] = sections!;
  const { data: subjects, error: e3 } = await db
    .from('subject')
    .insert([{ tenant_id: tenantId, code: `MA${runId}`, name_en: 'Maths' }, { tenant_id: tenantId, code: `UR${runId}`, name_en: 'Urdu' }])
    .select('id, name_en')
    .order('name_en');
  if (e3) throw new Error(e3.message);
  const [maths, urdu] = subjects!;
  const { error: e4 } = await db
    .from('class_subject')
    .insert([maths!, urdu!].map((x) => ({ tenant_id: tenantId, campus_id: campusId, session_id: session!.id, class_level_id: level!.id, subject_id: x.id, weekly_periods: 5 })));
  if (e4) throw new Error(e4.message);

  await signInAs(page, owner.email);
  await page.goto('/academic-setup/timetable-teachers');
  await expect(page.getByTestId('teacher-chips')).toContainText('sana user');

  // Teachers without a login are counted here (not the accountant), and given logins under Staff.
  const notice = page.getByTestId('teachers-without-login');
  await expect(notice).toContainText('1 teacher has no login yet');
  await notice.getByRole('link', { name: 'Give them one by one' }).click();
  await expect(page).toHaveURL(/\/staff\/logins$/);
  await expect(page.getByTestId('no-login-row').filter({ hasText: 'Accounts Person' })).toContainText('Accountant');

  // Her role was never recorded, so it must be picked.
  const row = page.getByTestId('no-login-row').filter({ hasText: 'Ayesha Khan' });
  await expect(row).toContainText('Role not set');
  await row.getByRole('radio', { name: 'Email invitation' }).click();
  await row.getByLabel('Their email').fill(`ayesha-${runId}@teach-assign.test`);
  await row.getByRole('button', { name: 'Send login invitation' }).click();
  await expect(row.getByText('Choose their role')).toHaveCount(2);
  await row.getByLabel('Role').selectOption('subject_teacher');
  await row.getByRole('button', { name: 'Send login invitation' }).click();
  await expect(row.getByTestId('invite-link')).toContainText('/accept-invite/');
  await expect(row.getByTestId('share-whatsapp')).toHaveAttribute('href', /^https:\/\/wa\.me\/\?text=.*accept-invite/);
  const inviteLink = (await row.getByTestId('invite-link').textContent())!.trim();

  await page.goto('/academic-setup/timetable-teachers');
  // Class 5 A: Maths to Sana, Urdu to Bilal, copied to Class 5 B.
  await page.getByTestId('grid-section').selectOption(a!.id);
  await page.getByLabel('Teacher for Maths').selectOption(sana.userId);
  await page.getByLabel('Teacher for Urdu').selectOption(bilal.userId);
  await page.getByLabel('Class 5 B').check();
  await page.getByTestId('save-section-teachers').click();
  await expect(page.getByText(/Saved for 2 sections/)).toBeVisible();
  await expect.poll(async () => (await db.from('section_subject_teacher').select('id').in('section_id', [a!.id, b!.id]).is('effective_to', null)).data?.length).toBe(4);

  // Changing a teacher again the same day works.
  await page.getByLabel('Teacher for Maths').selectOption(bilal.userId);
  await page.getByTestId('save-section-teachers').click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await expect.poll(async () => (await db.from('section_subject_teacher').select('staff_id').eq('section_id', a!.id).eq('subject_id', maths!.id).is('effective_to', null).single()).data?.staff_id).toBe(bilal.userId);

  // Copying never clears a subject the other section already has: 5 A's Urdu is emptied, 5 B keeps Bilal.
  await page.getByLabel('Teacher for Urdu').selectOption('');
  await page.getByLabel('Class 5 B').check();
  await page.getByTestId('save-section-teachers').click();
  await expect(page.getByText(/Saved for 2 sections/)).toBeVisible();
  await expect.poll(async () => (await db.from('section_subject_teacher').select('staff_id').eq('section_id', b!.id).eq('subject_id', urdu!.id).is('effective_to', null).maybeSingle()).data?.staff_id).toBe(bilal.userId);
  await expect.poll(async () => (await db.from('section_subject_teacher').select('staff_id').eq('section_id', a!.id).eq('subject_id', urdu!.id).is('effective_to', null).maybeSingle()).data?.staff_id ?? null).toBeNull();

  // The join screen already carries the name on her staff record.
  await page.context().clearCookies();
  await page.goto(new URL(inviteLink).pathname);
  await expect(page.getByLabel('Your full name')).toHaveValue('Ayesha Khan');
});

test('every teacher without a login gets one in a single click, with slips to print', async ({ page }) => {
  const { db, tenantId, campusId, owner, runId } = await seedHrTenant('teach-bulk-login');
  const { error } = await db.from('staff').insert([
    { tenant_id: tenantId, campus_id: campusId, employee_code: `T1-${runId}`, cnic: '42101-1234567-1', gender: 'female', full_name: 'Ayesha Khan', doj: '2020-01-01' },
    { tenant_id: tenantId, campus_id: campusId, employee_code: `T2-${runId}`, cnic: '42101-1234567-2', gender: 'male', full_name: 'Hamid Raza', doj: '2020-01-01', login_role: 'class_teacher' },
    { tenant_id: tenantId, campus_id: campusId, employee_code: `AC-${runId}`, cnic: '42101-1234567-3', gender: 'male', full_name: 'Accounts Person', doj: '2020-01-01', login_role: 'accountant' },
  ]);
  if (error) throw new Error(error.message);

  await signInAs(page, owner.email);
  await page.goto('/academic-setup/timetable-teachers');
  await page.getByTestId('create-teacher-logins').click();
  await page.getByTestId('confirm-teacher-logins').click();
  await expect(page.getByText('2 logins created.')).toBeVisible();
  const slips = page.getByTestId('teacher-login-slips');
  await expect(slips).toContainText('Ayesha Khan');
  await expect(slips).toContainText('Hamid Raza');
  await expect(slips).not.toContainText('Accounts Person');

  const { data: staff } = await db.from('staff').select('full_name, user_id, login_role').eq('tenant_id', tenantId).in('full_name', ['Ayesha Khan', 'Hamid Raza', 'Accounts Person']).order('full_name');
  expect(staff!.map((s) => [s.full_name, !!s.user_id, s.login_role])).toEqual([
    ['Accounts Person', false, 'accountant'],
    ['Ayesha Khan', true, 'subject_teacher'],
    ['Hamid Raza', true, 'class_teacher'],
  ]);
  // They are now on the teacher list.
  await page.reload();
  await expect(page.getByTestId('teacher-chips')).toContainText('Ayesha Khan');
  await expect(page.getByTestId('teachers-without-login')).toHaveCount(0);
});

test('login slips made from the class teacher dialog are gone when it is opened again', async ({ page }) => {
  const { db, tenantId, campusId, owner, runId } = await seedHrTenant('teach-slips-once');
  const { data: session } = await db.from('academic_session').select('id').eq('tenant_id', tenantId).limit(1).single();
  const { data: level } = await db.from('class_level').select('id').eq('tenant_id', tenantId).eq('code', '6').single();
  const { data: sections, error } = await db
    .from('class_section')
    .insert(['A', 'B'].map((name) => ({ tenant_id: tenantId, campus_id: campusId, session_id: session!.id, class_level_id: level!.id, name, capacity: 30 })))
    .select('id, name')
    .order('name');
  if (error) throw new Error(error.message);
  const [first, second] = sections!;
  const staffError = (await db.from('staff').insert({ tenant_id: tenantId, campus_id: campusId, employee_code: `T1-${runId}`, cnic: '42101-1234567-1', gender: 'female', full_name: 'Ayesha Khan', doj: '2020-01-01' })).error;
  if (staffError) throw new Error(staffError.message);

  await signInAs(page, owner.email);
  await page.goto('/academic-setup/classes-sections');
  await page.getByTestId(`assign-teacher-${first!.id}`).click();
  await page.getByTestId('create-teacher-logins').click();
  await page.getByTestId('confirm-teacher-logins').click();
  await expect(page.getByTestId('teacher-login-slips')).toContainText('Ayesha Khan');
  await page.getByRole('button', { name: 'Cancel' }).last().click();

  await page.getByTestId(`assign-teacher-${second!.id}`).click();
  await expect(page.getByTestId('select-teacher-trigger')).toBeVisible();
  await expect(page.getByTestId('teacher-login-slips')).toHaveCount(0);
});
