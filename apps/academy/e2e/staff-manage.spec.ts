import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';

test('the owner edits a staff member, changes roles and a username, suspends a login and deletes a record added by mistake', async ({ page }) => {
  const { db, tenantId, campusId, owner, runId } = await seedHrTenant('staff-manage');
  const slug = `staff-manage-${runId}`;
  const staff = (name: string, i: number, extra: Record<string, unknown> = {}) => ({
    tenant_id: tenantId, campus_id: campusId, employee_code: `SM-${runId}-${i}`, cnic: `42101-66600${i}0-${i}`, gender: 'female', doj: '2020-01-01', full_name: name, ...extra,
  });
  const { data: login } = await db.auth.admin.createUser({ email: `bilal@${slug}.users.seena.local`, password: 'e2e-test-password-123!', email_confirm: true });
  await db.from('app_user').insert({ user_id: login.user!.id, tenant_id: tenantId, app_role: 'accountant', full_name: 'Bilal', username: 'bilal' });
  await db.from('user_campus').insert({ user_id: login.user!.id, tenant_id: tenantId, campus_id: campusId });
  const { data: rows, error } = await db
    .from('staff')
    .insert([staff(`Sana ${runId}`, 1), staff(`Bilal ${runId}`, 2, { user_id: login.user!.id, login_role: 'accountant' }), staff(`Hina ${runId}`, 3), staff(`Example ${runId}`, 4)])
    .select('id, full_name');
  if (error) throw new Error(error.message);
  const hina = rows!.find((r) => r.full_name === `Hina ${runId}`)!;
  await db.from('staff_attendance').insert({ tenant_id: tenantId, campus_id: campusId, staff_id: hina.id, att_date: '2026-12-01', status: 'present' });

  const menu = async (name: string, item: string) => {
    await page.getByTestId(`staff-actions-${name}`).click();
    await page.getByRole('menuitem', { name: item }).click();
  };

  await signInAs(page, owner.email);
  await page.goto('/staff');

  // Edit details.
  await menu(`Sana ${runId}`, 'Edit details');
  const form = page.getByTestId('staff-details-form');
  await form.getByLabel('Name', { exact: true }).fill(`Sana Malik ${runId}`);
  await form.getByLabel('Mobile', { exact: true }).fill('0300-5556667');
  await form.getByLabel('Contract').selectOption('visiting');
  await page.getByTestId('save-staff-details').click();
  await expect(page.getByText(`Saved Sana Malik ${runId}'s details.`)).toBeVisible();
  await expect(page.getByTestId(`staff-directory-row-Sana Malik ${runId}`)).toBeVisible();
  await expect.poll(async () => (await db.from('staff').select('contract_type').eq('id', rows![0]!.id).single()).data?.contract_type).toBe('visiting');

  // Change role.
  await menu(`Sana Malik ${runId}`, 'Change role');
  await page.getByTestId('change-staff-role-select').selectOption('class_teacher');
  await page.getByTestId('save-staff-role').click();
  await expect(page.getByTestId(`staff-designation-Sana Malik ${runId}`)).toHaveText('Class Teacher');

  // An accountant who also takes classes: they keep their role and appear on the Teachers page.
  await menu(`Bilal ${runId}`, 'Edit details');
  await page.getByTestId('also-teaches').check();
  await page.getByTestId('save-staff-details').click();
  await expect(page.getByText(`Saved Bilal ${runId}'s details.`)).toBeVisible();
  await expect(page.getByTestId(`staff-designation-Bilal ${runId}`)).toContainText('Accountant');
  await expect(page.getByTestId(`staff-designation-Bilal ${runId}`)).toContainText('also teaches');
  await page.goto('/academic-setup/timetable-teachers');
  await expect(page.getByTestId('teacher-chips')).toContainText('Bilal');
  await page.goto('/staff');

  // Change username, then suspend the login.
  await menu(`Bilal ${runId}`, 'Login and password');
  await page.getByLabel('Username').fill('bilal.ahmed');
  await page.getByTestId('save-staff-username').click();
  await expect(page.getByText(`They now sign in as bilal.ahmed@${slug}`)).toBeVisible();
  await expect.poll(async () => (await db.auth.admin.getUserById(login.user!.id)).data.user?.email).toBe(`bilal.ahmed@${slug}.users.seena.local`);
  await menu(`Bilal ${runId}`, 'Login and password');
  await page.getByTestId('toggle-staff-login').click();
  await expect(page.getByText(`Bilal ${runId}'s login is suspended.`)).toBeVisible();
  await expect.poll(async () => (await db.from('app_user').select('status').eq('user_id', login.user!.id).single()).data?.status).toBe('suspended');

  // Delete: refused for someone with attendance, done for a record added by mistake.
  await menu(`Hina ${runId}`, 'Delete — added by mistake');
  await page.getByTestId('confirm-delete-staff').click();
  await expect(page.getByText(/already have records here \(staff attendance\)/)).toBeVisible();
  await page.keyboard.press('Escape');
  await menu(`Example ${runId}`, 'Delete — added by mistake');
  await page.getByTestId('confirm-delete-staff').click();
  await expect(page.getByText(`Example ${runId} is deleted.`)).toBeVisible();
  await expect(page.getByTestId(`staff-directory-row-Example ${runId}`)).toHaveCount(0);
  await expect.poll(async () => (await db.from('staff').select('id').eq('tenant_id', tenantId).eq('full_name', `Example ${runId}`)).data?.length).toBe(0);
});
