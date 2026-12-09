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
  await notice.getByRole('link', { name: 'Give them logins' }).click();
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
