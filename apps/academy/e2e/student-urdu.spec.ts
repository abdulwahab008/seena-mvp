import { test, expect } from '@playwright/test';
import { seedFeesTenant, SEED_PASSWORD } from './support/fees-seed';

// Audit UX-06: a student reads the student pages in Urdu, right to left, as a parent does in the
// parent portal. The choice is kept on the student's account.
test('a student switches the student pages to Urdu and back', async ({ page }) => {
  test.setTimeout(120000);
  const seed = await seedFeesTenant(1, 'student-urdu');
  const { data: enrolment } = await seed.db.from('enrolment').select('student_id').eq('campus_id', seed.campusId).single();
  const studentEmail = `student.${enrolment!.student_id}@student.seena.local`;
  const { data: su } = await seed.db.auth.admin.createUser({ email: studentEmail, password: SEED_PASSWORD, email_confirm: true });
  await seed.db.from('student_portal_account').insert({ tenant_id: seed.tenant, campus_id: seed.campusId, student_id: enrolment!.student_id, user_id: su.user!.id, must_change_password: false });

  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(studentEmail);
  await page.getByLabel('Password').fill(SEED_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(/\/student/);
  await expect(page.getByRole('heading', { name: 'Class Timetable' })).toBeVisible();

  await page.getByTestId('language-toggle').click();
  const urdu = page.locator('div[dir="rtl"][lang="ur"]');
  await expect(urdu).toBeVisible();
  await expect(page.getByRole('heading', { name: 'کلاس کا ٹائم ٹیبل' })).toBeVisible();
  await expect(page).toHaveTitle(/طالب علم پورٹل/);

  await page.getByRole('link', { name: 'حاضری' }).click();
  await expect(page.getByRole('heading', { name: 'حاضری کا ریکارڈ' })).toBeVisible();
  await page.getByRole('link', { name: 'کوئز' }).click();
  await expect(page.getByText('ابھی کوئی کوئز نہیں۔')).toBeVisible();

  // Kept on the account: it holds after a reload, and the same switch brings English back.
  await page.reload();
  await expect(urdu).toBeVisible();
  await page.getByTestId('language-toggle').click();
  await expect(page.locator('div[dir="ltr"][lang="en"]').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Quizzes' })).toBeVisible();
  await expect(page.getByText('No quizzes yet.')).toBeVisible();
});
