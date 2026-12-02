import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';

test('an owner adds common subjects and sets every class’s weekly periods from one table, inside Academics → Timetable', async ({ page }) => {
  const { owner } = await seedHrTenant('subjects-periods');
  await signInAs(page, owner.email);
  await page.goto('/academic-setup/curriculum');

  // The timetable's pages are tabs of one Academics item, in setup order.
  const tabs = page.getByRole('navigation', { name: 'Timetable pages' });
  await expect(tabs.getByRole('link')).toHaveText(['School Timings', 'Subjects & Periods', 'Teachers', 'Timetable', 'Substitutions', 'Free Teachers & Rooms', 'Print', 'My Timetable']);

  const table = page.getByTestId('periods-table');
  await table.getByTestId('add-common-subjects').click();
  await expect(page.getByText(/Common subjects added/)).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'Islamiyat' })).toBeVisible();

  await table.getByTestId('fill-typical').click();
  const firstEnglish = table.getByRole('spinbutton', { name: /English periods a week/ }).first();
  await expect(firstEnglish).toHaveValue('6');
  await firstEnglish.fill('7');
  await table.getByTestId('save-periods').click();
  await expect(page.getByText('Subjects and periods saved.')).toBeVisible();

  await page.reload();
  await expect(page.getByTestId('periods-table').getByRole('spinbutton', { name: /English periods a week/ }).first()).toHaveValue('7');
});
