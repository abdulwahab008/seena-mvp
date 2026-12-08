import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';

test('an owner starts stages from the national scheme, makes them their own, and fills every class from them', async ({ page }) => {
  const { owner } = await seedHrTenant('subjects-periods');
  await signInAs(page, owner.email);
  await page.goto('/academic-setup/curriculum');

  // The timetable's pages are tabs of one Academics item, in setup order.
  const tabs = page.getByRole('navigation', { name: 'Timetable pages' });
  await expect(tabs.getByRole('link')).toHaveText(['School Timings', 'Subjects & Periods', 'Teachers', 'Timetable', 'Substitutions', 'Free Teachers & Rooms', 'Print', 'My Timetable']);

  const panel = page.getByTestId('stages-panel');
  await panel.getByTestId('start-national-scheme').click();
  await expect(page.getByText(/Stages made from the national scheme/)).toBeVisible();
  await expect(panel.getByTestId('stage-card')).toHaveCount(6);
  // Each stage opens from its one-line summary.
  const stage = (name: string) => panel.locator(`[data-stage="${name}"]`);
  const open = (name: string) => stage(name).locator('summary').click();
  await expect(stage('Classes 4–5')).toContainText('Class 4, Class 5 · 9 subjects, 40 periods a week');

  // Rename a stage.
  await open('Classes 1–3');
  await stage('Classes 1–3').getByRole('textbox').fill('Junior School');
  await stage('Classes 1–3').getByRole('button', { name: 'Rename' }).click();
  await expect(stage('Junior School')).toBeVisible();

  // Class 9 drops Biology.
  await open('Class 9');
  await stage('Class 9').getByRole('button', { name: 'Remove Biology from Class 9' }).click();
  await stage('Class 9').getByRole('button', { name: 'Save subjects' }).click();
  await expect(page.getByText('Class 9 subjects saved.')).toBeVisible();

  // A stage of the school's own for Class 11, with English.
  await panel.getByRole('textbox', { name: 'New stage name' }).fill('Senior School');
  await panel.getByRole('button', { name: 'Add stage' }).click();
  await expect(stage('Senior School')).toContainText('No classes yet');
  await open('Senior School');
  await stage('Senior School').getByRole('button', { name: 'Class 11' }).click();
  await expect(stage('Senior School').getByRole('button', { name: 'Class 11' })).toHaveAttribute('aria-pressed', 'true');
  await stage('Senior School').getByLabel('Add a subject to Senior School').selectOption({ label: 'English' });
  await stage('Senior School').getByRole('spinbutton', { name: 'Senior School English periods a week' }).fill('5');
  await stage('Senior School').getByRole('button', { name: 'Save subjects' }).click();
  await expect(page.getByText('Senior School subjects saved.')).toBeVisible();

  await page.reload();
  const table = page.getByTestId('periods-table');
  await table.getByTestId('fill-from-stages').click();
  const cell = (cls: string, subject: string) => table.getByRole('spinbutton', { name: `${cls} ${subject} periods a week`, exact: true });
  await expect(cell('Class 5', 'Drawing')).toHaveValue('2');
  await expect(cell('Class 7', 'Drawing')).toHaveValue('');
  await expect(cell('Class 9', 'Physics')).toHaveValue('6');
  await expect(cell('Class 9', 'Biology')).toHaveValue('');
  await expect(cell('Class 10', 'Biology')).toHaveValue('6');
  await expect(cell('Class 11', 'English')).toHaveValue('5');
  await expect(cell('Class 12', 'English')).toHaveValue('');

  await cell('Class 1', 'English').fill('7');
  await table.getByTestId('save-periods').click();
  await expect(page.getByText('Subjects and periods saved.')).toBeVisible();
  await page.reload();
  await expect(cell('Class 1', 'English')).toHaveValue('7');
  await expect(cell('Class 11', 'English')).toHaveValue('5');

  // Deleting a stage keeps its classes' subjects; the class is just no longer in a stage.
  await open('Senior School');
  await stage('Senior School').getByRole('button', { name: 'Delete stage' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete stage' }).click();
  await expect(page.getByText('Senior School deleted.')).toBeVisible();
  await expect(panel.getByTestId('stage-card')).toHaveCount(6);
  await expect(cell('Class 11', 'English')).toHaveValue('5');
});
