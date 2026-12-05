import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';

test('the owner sees each person’s role in the directory and moves several staff into a department at once', async ({ page }) => {
  const { db, tenantId, campusId, owner, runId } = await seedHrTenant('bulk-dept');
  const { data: dept, error: e1 } = await db.from('department').insert({ tenant_id: tenantId, code: 'ACC', name_en: 'Accounts' }).select('id').single();
  if (e1) throw new Error(e1.message);
  const people = [
    { full_name: `Rabia ${runId}`, cnic: '42101-7770001-1', login_role: 'accountant' },
    { full_name: `Sadia ${runId}`, cnic: '42101-7770002-2', login_role: 'receptionist' },
    { full_name: `Tariq ${runId}`, cnic: '42101-7770003-3', login_role: null },
  ];
  const { error: e2 } = await db
    .from('staff')
    .insert(people.map((p, i) => ({ ...p, tenant_id: tenantId, campus_id: campusId, employee_code: `BD-${runId}-${i}`, gender: 'female', doj: '2020-01-01' })));
  if (e2) throw new Error(e2.message);

  await signInAs(page, owner.email);
  await page.goto('/staff/directory');
  await expect(page.getByTestId(`staff-designation-Rabia ${runId}`)).toHaveText('Accountant');
  await expect(page.getByTestId(`staff-designation-Sadia ${runId}`)).toHaveText('Receptionist');
  await expect(page.getByTestId(`staff-designation-Tariq ${runId}`)).toHaveText('Role not set');

  await page.getByLabel(`Select Rabia ${runId}`).check();
  await page.getByLabel(`Select Sadia ${runId}`).check();
  await expect(page.getByTestId('bulk-dept-bar')).toContainText('2 selected');
  await page.getByTestId('bulk-dept-select').selectOption(dept!.id);
  await page.getByTestId('bulk-dept-assign').click();
  await expect(page.getByText('2 people moved to Accounts.')).toBeVisible();
  await expect(page.getByTestId(`staff-dept-Rabia ${runId}`)).toContainText('Accounts');

  await expect
    .poll(async () => (await db.from('staff').select('full_name, department_id').eq('tenant_id', tenantId).eq('department_id', dept!.id)).data?.length)
    .toBe(2);
  const { data: tariq } = await db.from('staff').select('department_id').eq('tenant_id', tenantId).eq('full_name', `Tariq ${runId}`).single();
  expect(tariq!.department_id).toBeNull();

  // Tariq's role was never recorded: set it from the same bar.
  await page.getByLabel(`Select Tariq ${runId}`).check();
  await page.getByTestId('bulk-role-select').selectOption('class_teacher');
  await page.getByTestId('bulk-role-assign').click();
  await expect(page.getByText('1 person is now Class Teacher.')).toBeVisible();
  await expect(page.getByTestId(`staff-designation-Tariq ${runId}`)).toHaveText('Class Teacher');
  await expect.poll(async () => (await db.from('staff').select('login_role').eq('tenant_id', tenantId).eq('full_name', `Tariq ${runId}`).single()).data?.login_role).toBe('class_teacher');
});
