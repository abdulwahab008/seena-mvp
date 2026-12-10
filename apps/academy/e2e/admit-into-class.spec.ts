import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';

test('a student is admitted straight into a class from the admit form', async ({ page }) => {
  const { db, tenantId: tenant_id, campusId: campus_id, owner } = await seedHrTenant('admit-class');
  const { data: session } = await db.from('academic_session').select('id').eq('tenant_id', tenant_id).limit(1).single();
  const { data: level } = await db.from('class_level').select('id').eq('tenant_id', tenant_id).eq('code', '6').single();
  const { error } = await db.from('class_section').insert({ tenant_id, campus_id, session_id: session!.id, class_level_id: level!.id, name: 'A', capacity: 30 });
  if (error) throw new Error(error.message);

  await signInAs(page, owner.email);
  await page.goto('/students');
  await page.getByTestId('student-gender-trigger').click();
  await page.getByRole('option', { name: 'Female', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Hira Saleem');
  await page.getByLabel('Date of birth').fill('2014-03-01');
  await page.getByTestId('student-section-trigger').click();
  await page.getByRole('option', { name: 'Class 6 A', exact: true }).click();
  await page.getByRole('button', { name: 'Admit student' }).click();
  await expect(page.getByText('Hira Saleem admitted.')).toBeVisible();
  await expect(page).toHaveURL(/\/students\/[0-9a-f-]+$/);

  const studentId = page.url().split('/').pop()!;
  const { data: enrolment } = await db.from('enrolment').select('class_level_id').eq('student_id', studentId).single();
  expect(enrolment?.class_level_id).toBe(level!.id);
});
