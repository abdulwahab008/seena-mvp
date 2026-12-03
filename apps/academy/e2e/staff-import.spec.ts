import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';

test('an owner imports staff from a spreadsheet: bad rows are skipped, good rows get employee codes and logins', async ({ page }) => {
  const { db, tenantId, owner, runId } = await seedHrTenant('staff-import');
  const n = String(Date.now()).slice(-6);
  const cnic = (tail: string) => `35202-${n}${tail}-1`;
  await signInAs(page, owner.email);

  await page.goto('/staff');
  await page.getByTestId('import-staff-link').click();
  await expect(page).toHaveURL(/\/staff\/import$/);
  const template = await page.request.get('/staff/import/template');
  expect(await template.text()).toContain('Name,Gender,CNIC,Date of birth,Date of joining,Mobile,Role,Department,Contract type,Email');

  const csv = [
    'Name,Gender,CNIC,Date of birth,Date of joining,Mobile,Role,Department,Contract type,Email',
    `Ayesha ${runId},Female,${cnic('1')},15/03/1992,01/04/2024,0300-1234567,Teacher,,Permanent,ayesha-${runId}@staff-import.test`,
    `Bilal ${runId},M,${cnic('2')},1988-07-01,2020-08-15,0321-7654321,Accountant,,Contract,`,
    `Sana ${runId},Female,${cnic('3')},15/03/1992,01/04/2024,0300-1234567,Techer,,,`,
  ].join('\n');
  await page.getByTestId('staff-file').setInputFiles({ name: 'staff.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.getByTestId('check-staff-file').click();

  await expect(page.getByTestId('staff-preview-summary')).toHaveText('2 ready to add · 1 need fixing (they will be skipped)');
  await expect(page.getByTestId('staff-row-4')).toContainText('Role "Techer" is not one the app knows');
  await expect(page.getByTestId('staff-row-3')).toContainText('Accountant');
  await expect(page.getByTestId('staff-row-2')).toContainText('Email invitation');
  await expect(page.getByTestId('staff-row-3')).toContainText('Username');

  await page.getByTestId('import-staff').click();
  await expect(page.getByTestId('staff-import-result')).toContainText('Added 2 staff');
  // Ayesha has an email, so she gets an invitation; Bilal has none, so he gets a username slip.
  await expect(page.getByTestId('import-invites')).toContainText(`ayesha-${runId}@staff-import.test`);
  const slip = page.getByTestId('import-slips').getByTestId('login-slip');
  await expect(slip).toHaveCount(1);
  await expect(slip).toContainText(`Bilal ${runId}`);
  const username = (await slip.getByTestId('slip-username').textContent())!.trim();
  const password = (await slip.getByTestId('slip-password').textContent())!.trim();
  expect(username).toMatch(/^bilal\d{3,}$/);
  const signInUrl = new URL((await slip.textContent())!.match(/Sign in at (\S+?login\?school=[a-z0-9-]+)/)![1]!);

  const { data } = await db.from('staff').select('full_name, employee_code, contract_type').eq('tenant_id', tenantId).like('full_name', `%${runId}`);
  expect((data ?? []).map((s) => s.full_name).sort()).toEqual([`Ayesha ${runId}`, `Bilal ${runId}`]);
  expect((data ?? []).every((s) => s.employee_code)).toBe(true);

  // The same file again: both CNICs are already on staff, so nothing new is added and each is named.
  await page.getByTestId('staff-file').setInputFiles({ name: 'staff.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.getByTestId('check-staff-file').click();
  await page.getByTestId('import-staff').click();
  await expect(page.getByTestId('staff-import-result')).toContainText('Added 0 staff');
  await expect(page.getByTestId('staff-import-result')).toContainText(`Row 2 (Ayesha ${runId}): Already on staff (same CNIC).`);

  // Bilal signs in with the bare username on the school's own link and must choose his own password.
  await page.context().clearCookies();
  await page.goto(signInUrl.pathname + signInUrl.search);
  await page.getByLabel('Email, username or GR number').fill(username);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/change-password/);
});
