import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs, userClient } from './support/hr-seed';
import { todayPk } from './support/today';

// Audit fixes HR-10, HR-22, HR-13 and HR-11, seen from the screens.

test('an HR manager adds a staff member without being offered a login they cannot give', async ({ page }) => {
  const { db, tenantId, mkUser } = await seedHrTenant('add-staff-hr-e2e');
  const hr = await mkUser('hr', 'hr_manager');

  await signInAs(page, hr.email);
  await page.goto('/staff');
  await page.getByTestId('open-add-staff-modal').click();
  // No email box to lose the form over, and no subject chips that were never saved.
  await expect(page.getByTestId('login-by-leader')).toBeVisible();
  await expect(page.getByTestId('staff-email')).toHaveCount(0);
  await expect(page.getByText('Subjects they can teach')).toHaveCount(0);
  await expect(page.getByTestId('teachable-hint')).toBeVisible();

  const suffix = Math.floor(1000000 + Math.random() * 9000000);
  await page.getByTestId('staff-full-name').fill(`Nadia New ${suffix}`);
  await page.getByTestId('staff-cnic').fill(`35201-${suffix}-2`);
  await page.getByTestId('staff-dob').fill('1990-03-12');
  await page.getByTestId('staff-doj').fill('2025-08-01');
  await page.getByTestId('staff-mobile').fill('0300-1112233');
  await page.getByTestId('submit-staff-registration').click();
  await expect(page.getByTestId('staff-created-success-card')).toContainText(`Nadia New ${suffix}`);

  const { data: row } = await db.from('staff').select('login_role, user_id').eq('tenant_id', tenantId).eq('full_name', `Nadia New ${suffix}`).single();
  expect(row!.login_role).toBe('subject_teacher');
  expect(row!.user_id).toBeNull();

  // The same call with an email, as an older screen would send it: saved, login left out, nothing lost.
  const hr$ = await userClient(hr.email);
  const { data: campus } = await db.from('campus').select('id').eq('tenant_id', tenantId).single();
  const viaApi = await hr$.rpc('register_staff_member', {
    p_campus_id: campus!.id,
    p_full_name: 'Omar Emailed',
    p_gender: 'male',
    p_cnic: `35202-${suffix}-3`,
    p_role: 'subject_teacher',
    p_email: `omar-${suffix}@add-staff-hr-e2e.test`,
  });
  expect(viaApi.error).toBeNull();
  expect((viaApi.data as { login_skipped: boolean }).login_skipped).toBe(true);
});

test('a leaver with a library book and timetable periods is not signed off until both are dealt with', async ({ page }) => {
  test.setTimeout(180000);
  const { db, tenantId, campusId, mkUser, owner } = await seedHrTenant('exit-checks-e2e');
  const hr = await mkUser('hr', 'hr_manager');
  const librarian = await mkUser('lib', 'librarian');
  const teacher = await mkUser('teacher', 'subject_teacher', { staff: {} });
  const today = todayPk();

  // The teacher holds one library book and teaches one period on the published timetable.
  const owner$ = await userClient(owner.email);
  const { data: session } = await db.from('academic_session').select('id').eq('tenant_id', tenantId).single();
  const { data: level } = await db.from('class_level').select('id').eq('tenant_id', tenantId).eq('code', '1').single();
  const section = await owner$.rpc('create_section', { p_campus_id: campusId, p_session_id: session!.id, p_class_level_id: level!.id, p_name: 'A', p_capacity: 40 });
  expect(section.error).toBeNull();
  const { data: title } = await db.from('library_title').insert({ tenant_id: tenantId, title: 'Teaching Physics' }).select('id').single();
  const { data: copy } = await db
    .from('library_copy')
    .insert({ tenant_id: tenantId, campus_id: campusId, title_id: title!.id, accession_no: 'ACC-1', barcode: 'BC-EXIT-1', status: 'issued' })
    .select('id')
    .single();
  const { data: loan, error: loanError } = await db
    .from('library_loan')
    .insert({ tenant_id: tenantId, campus_id: campusId, copy_id: copy!.id, borrower_id: teacher.userId, borrower_role: 'teacher', due_on: today, policy_snapshot: {} })
    .select('id')
    .single();
  expect(loanError).toBeNull();
  const { data: subject } = await db.from('subject').insert({ tenant_id: tenantId, code: 'EX-PHY', name_en: 'Physics', name_ur: 'طبیعیات' }).select('id').single();
  const { data: version, error: versionError } = await db
    .from('timetable_version')
    .insert({ tenant_id: tenantId, campus_id: campusId, session_id: session!.id, shift: 'MORNING', name: 'Term timetable', status: 'PUBLISHED', published_at: new Date().toISOString(), version_no: 1, effective_from: today })
    .select('id')
    .single();
  expect(versionError).toBeNull();
  const slot = await db
    .from('timetable_slot')
    .insert({ tenant_id: tenantId, campus_id: campusId, timetable_version_id: version!.id, section_id: section.data as string, weekday: 1, period_no: 1, subject_id: subject!.id, staff_id: teacher.userId })
    .select('id')
    .single();
  expect(slot.error).toBeNull();

  const hr$ = await userClient(hr.email);
  const started = await hr$.rpc('initiate_staff_exit', { p_staff_id: teacher.staffId!, p_exit_type: 'resignation', p_last_working_date: today, p_reason: 'Moving away' });
  expect(started.error).toBeNull();
  const exitUrl = `/staff/exits/${started.data as string}`;

  // The librarian is told what is out and cannot sign off.
  await signInAs(page, librarian.email);
  await page.goto(exitUrl);
  await expect(page.getByTestId('check-loans')).toContainText('1');
  await expect(page.getByTestId('check-periods')).toContainText('1');
  await page.getByTestId('clear-library_dues').click();
  await expect(page.getByTestId('clearance-library_dues')).toContainText('still has library books out');
  await db.from('library_loan').update({ returned_at: new Date().toISOString() }).eq('id', loan!.id);
  await page.reload();
  await expect(page.getByTestId('check-loans')).toHaveCount(0);
  await page.getByTestId('clear-library_dues').click();
  await expect(page.getByTestId('clearance-library_dues')).toContainText(/· cleared \d/);

  // HR waives the rest and still cannot complete: the period is in the teacher's name.
  const { data: items } = await db.from('staff_clearance_item').select('item_code').eq('exit_id', started.data as string).neq('item_code', 'library_dues');
  for (const i of items ?? []) {
    expect((await hr$.rpc('waive_exit_item', { p_exit_id: started.data as string, p_item_code: i.item_code, p_reason: 'Nothing was issued to them' })).error).toBeNull();
  }
  await page.context().clearCookies();
  await signInAs(page, hr.email);
  await page.goto(exitUrl);
  await expect(page.getByTestId('leave-teaching')).toHaveCount(0);
  await page.getByTestId('complete-exit').click();
  await expect(page.getByTestId('complete-error')).toContainText('still on the published timetable');
  await expect(page.getByTestId('exit-status')).not.toHaveText('Completed');

  // The owner can let them go with the period still in their name; the exit says so afterwards.
  await page.context().clearCookies();
  await signInAs(page, owner.email);
  await page.goto(exitUrl);
  await page.getByTestId('leave-teaching').check();
  await page.getByTestId('complete-exit').click();
  await expect(page.getByTestId('exit-status')).toHaveText('Completed');
  await expect(page.getByTestId('teaching-left')).toBeVisible();
  const { data: staffRow } = await db.from('staff').select('employment_status').eq('id', teacher.staffId!).single();
  expect(staffRow!.employment_status).toBe('exited');
});

test('a grievance about the HR manager is not shown to the HR manager', async ({ page }) => {
  const { db, tenantId, mkUser, owner } = await seedHrTenant('grievance-about-e2e');
  const hr = await mkUser('hr', 'hr_manager');
  const teacher = await mkUser('teacher', 'subject_teacher', { staff: {} });

  await signInAs(page, teacher.email);
  await page.goto('/staff/grievances');
  await page.getByTestId('grievance-about').selectOption(hr.userId);
  await page.getByLabel('Subject').fill('Shouted at in the staff room');
  await page.getByLabel('What is the problem?').fill('The HR manager shouted at me in front of colleagues.');
  await page.getByRole('button', { name: 'Send to HR' }).click();
  await expect(page.getByText('The person it is about cannot see it.')).toBeVisible();
  await expect(page.getByTestId('grievance-row')).toContainText('Shouted at in the staff room');
  const { data: saved } = await db.from('staff_grievance').select('about_user_id').eq('tenant_id', tenantId).single();
  expect(saved!.about_user_id).toBe(hr.userId);

  await page.context().clearCookies();
  await signInAs(page, hr.email);
  await page.goto('/staff/grievances');
  await expect(page.getByText('Shouted at in the staff room')).toHaveCount(0);

  await page.context().clearCookies();
  await signInAs(page, owner.email);
  await page.goto('/staff/grievances');
  await expect(page.getByTestId('grievance-row').filter({ hasText: 'Shouted at in the staff room' })).toBeVisible();
});
