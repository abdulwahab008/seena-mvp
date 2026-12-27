import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';

const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });

test('a staff member with no login gets qualifications and compliance papers on file', async ({ page }) => {
  const { db, tenantId, campusId, owner, runId } = await seedHrTenant('nologin-docs');
  const { data: alisha, error } = await db
    .from('staff')
    .insert({ tenant_id: tenantId, campus_id: campusId, employee_code: `NL-${runId}`, full_name: `Alisha ${runId}`, gender: 'female', cnic: '42101-7654321-0', contract_type: 'permanent', doj: '2024-04-01' })
    .select('id')
    .single();
  if (error) throw error;
  await signInAs(page, owner.email);

  await page.goto('/staff/qualifications');
  await page.getByTestId('qualification-staff-trigger').click();
  await page.getByRole('option', { name: `Alisha ${runId} (NL-${runId})` }).click();
  await page.getByTestId('qualification-level-trigger').click();
  await page.getByRole('option', { name: "Master's", exact: true }).click();
  await page.getByTestId('qualification-discipline-input').fill('English');
  await page.getByTestId('qualification-institution-input').fill('University of the Punjab');
  await page.getByTestId('qualification-year-input').fill('2015');
  await page.getByRole('button', { name: 'Add qualification' }).click();
  await expect(page.getByText('Qualification saved.')).toBeVisible();
  await expect(page.locator('[data-testid^="qualification-row-"]').filter({ hasText: `Alisha ${runId}` })).toContainText("Master's, English");
  const { data: q } = await db.from('staff_qualification').select('staff_id, staff_record_id').eq('tenant_id', tenantId).single();
  expect(q).toEqual({ staff_id: null, staff_record_id: alisha!.id });

  await page.goto('/staff/compliance');
  await page.getByLabel('Staff member').selectOption(alisha!.id);
  await page.getByLabel('Document').selectOption('police_verification');
  await page.getByLabel('Expires on').fill(iso(20));
  await page.getByTestId('save-document').click();
  await expect(page.getByTestId('expiring-row')).toContainText(`Alisha ${runId}`);
});
