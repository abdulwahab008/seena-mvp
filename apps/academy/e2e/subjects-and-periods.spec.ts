import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';

test('an owner adds common subjects and sets every class’s weekly periods from one table, inside Academics → Timetable', async ({ page }) => {
  const { db, tenantId: tenant_id, campusId: campus_id, owner } = await seedHrTenant('subjects-periods');
  await signInAs(page, owner.email);

  // Before there are school timings, there is no week to fill.
  await page.goto('/academic-setup/curriculum');
  await page.getByTestId('add-common-subjects').click();
  await expect(page.getByText(/Common subjects added/)).toBeVisible();
  await expect(page.getByTestId('fill-typical')).toHaveCount(0);
  await expect(page.getByTestId('periods-table').getByRole('link', { name: 'school timings' })).toBeVisible();

  // Eight teaching periods a day, Monday to Saturday: 48 a week.
  const { data: bell } = await db.from('bell_template').insert({ tenant_id, campus_id, shift: 'MORNING', code: 'STD', name: 'Standard', is_default: true }).select('id').single();
  const { error } = await db.from('bell_period').insert(
    [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ bell_template_id: bell!.id, segment_ordinal: n, period_no: n, kind: 'TEACHING', start_time: `${String(7 + n).padStart(2, '0')}:00`, end_time: `${String(7 + n).padStart(2, '0')}:40` })),
  );
  expect(error).toBeNull();
  await page.reload();

  // The timetable's pages are tabs of one Academics item, in setup order.
  const tabs = page.getByRole('navigation', { name: 'Timetable pages' });
  await expect(tabs.getByRole('link')).toHaveText(['School Timings', 'Subjects & Periods', 'Teachers', 'Timetable', 'Substitutions', 'Free Teachers & Rooms', 'Print', 'My Timetable']);

  const table = page.getByTestId('periods-table');
  await expect(table.getByRole('columnheader', { name: 'Islamiyat' })).toBeVisible();

  await table.getByTestId('fill-typical').click();
  await expect(table.getByRole('row').nth(1).getByRole('cell').last()).toHaveText('48 / 48');
  const firstEnglish = table.getByRole('spinbutton', { name: /English periods a week/ }).first();
  await expect(firstEnglish).toHaveValue('9');
  await firstEnglish.fill('7');
  await table.getByTestId('save-periods').click();
  await expect(page.getByText('Subjects and periods saved.')).toBeVisible();

  await page.reload();
  await expect(page.getByTestId('periods-table').getByRole('spinbutton', { name: /English periods a week/ }).first()).toHaveValue('7');
});
