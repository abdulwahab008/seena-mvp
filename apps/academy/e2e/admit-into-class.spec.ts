import { test, expect } from '@playwright/test';
import { pageReady } from './support/ready';
import { seedHrTenant, signInAs } from './support/hr-seed';

test('a student is admitted straight into a class from the admit form', async ({ page }) => {
  const { db, tenantId: tenant_id, campusId: campus_id, owner } = await seedHrTenant('admit-class');
  const { data: session } = await db.from('academic_session').select('id').eq('tenant_id', tenant_id).limit(1).single();
  const { data: level } = await db.from('class_level').select('id').eq('tenant_id', tenant_id).eq('code', '6').single();
  const { error } = await db.from('class_section').insert({ tenant_id, campus_id, session_id: session!.id, class_level_id: level!.id, name: 'A', capacity: 30 });
  if (error) throw new Error(error.message);

  await signInAs(page, owner.email);
  await page.goto('/students?admit=1');
  await page.getByTestId('student-gender-trigger').click();
  await page.getByRole('option', { name: 'Female', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Hira Saleem');
  await page.getByLabel('Date of birth').fill('2014-03-01');
  await page.getByRole('button', { name: 'Admit student' }).click();
  await expect(page.getByText('Choose a class', { exact: true }).last()).toBeVisible();
  await expect(page).toHaveURL(/\/students\?admit=1$/);
  await page.getByTestId('student-section-trigger').click();
  await page.getByRole('option', { name: 'Class 6 A', exact: true }).click();
  await page.getByRole('button', { name: 'Admit student' }).click();
  await expect(page.getByText('Hira Saleem admitted.')).toBeVisible();
  await expect(page).toHaveURL(/\/students\/[0-9a-f-]+$/);

  const studentId = page.url().split('/').pop()!;
  const { data: enrolment } = await db.from('enrolment').select('class_level_id').eq('student_id', studentId).single();
  expect(enrolment?.class_level_id).toBe(level!.id);
});

test('the owner gives a Nursery student a login from their page, and the student signs in with it', async ({ page, browser, baseURL }) => {
  const { db, tenantId: tenant_id, campusId: campus_id, owner } = await seedHrTenant('one-login');
  const { data: session } = await db.from('academic_session').select('id').eq('tenant_id', tenant_id).limit(1).single();
  const { data: level } = await db.from('class_level').select('id, name_en').eq('tenant_id', tenant_id).order('ordinal').limit(1).single();
  const { error } = await db.from('class_section').insert({ tenant_id, campus_id, session_id: session!.id, class_level_id: level!.id, name: 'A', capacity: 30 });
  if (error) throw new Error(error.message);

  await signInAs(page, owner.email);
  await page.goto('/students?admit=1');
  await page.getByTestId('student-gender-trigger').click();
  await page.getByRole('option', { name: 'Female', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Asma Noor');
  await page.getByLabel('Date of birth').fill('2022-03-01');
  await page.getByTestId('student-section-trigger').click();
  await page.getByRole('option', { name: `${level!.name_en} A`, exact: true }).click();
  await page.getByRole('button', { name: 'Admit student' }).click();
  await expect(page).toHaveURL(/\/students\/[0-9a-f-]+$/);

  await page.getByTestId('create-student-login').click();
  const username = (await page.getByTestId('slip-username').innerText()).trim();
  const password = (await page.getByTestId('slip-password').innerText()).trim();
  expect(username).toContain('@');
  await page.reload();
  await expect(page.getByTestId('student-login-name')).toContainText(username);
  await expect(page.getByTestId('create-student-login')).toHaveCount(0);

  const context = await browser.newContext({ baseURL: baseURL ?? undefined });
  const student = await context.newPage();
  await student.goto('/login');
  await pageReady(student);
  await student.getByLabel('Email').fill(username);
  await student.getByLabel('Password').fill(password);
  await student.getByRole('button', { name: 'Sign in' }).click();
  await student.waitForURL(/\/student/);
  await context.close();
});
