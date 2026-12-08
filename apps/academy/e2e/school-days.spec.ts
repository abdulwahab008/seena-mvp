import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';

test('an owner makes Saturday a day off, and periods a week and free periods follow', async ({ page }) => {
  const { db, tenantId: tenant_id, campusId: campus_id, owner } = await seedHrTenant('school-days');
  const { data: bell } = await db.from('bell_template').insert({ tenant_id, campus_id, shift: 'MORNING', code: 'STD', name: 'Standard', is_default: true }).select('id').single();
  await db.from('bell_period').insert(
    [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ bell_template_id: bell!.id, segment_ordinal: n, period_no: n, kind: 'TEACHING', start_time: `${String(7 + n).padStart(2, '0')}:00`, end_time: `${String(7 + n).padStart(2, '0')}:40` })),
  );
  await signInAs(page, owner.email);

  await page.goto('/academic-setup/bell-templates');
  const days = page.getByTestId('school-days');
  await expect(days.getByRole('button', { name: 'Saturday' })).toHaveAttribute('aria-pressed', 'true');
  await days.getByRole('button', { name: 'Saturday' }).click();
  await days.getByTestId('save-school-days').click();
  await expect(page.getByText(/School days saved/)).toBeVisible();

  const { data: campus } = await db.from('campus').select('working_days').eq('id', campus_id).single();
  expect(campus?.working_days).toEqual([1, 2, 3, 4, 5]);

  // Eight periods a day over five days.
  await page.goto('/academic-setup/curriculum');
  await page.getByTestId('add-common-subjects').click();
  await expect(page.getByText(/Common subjects added/)).toBeVisible();
  await page.getByTestId('fill-typical').click();
  await expect(page.getByTestId('periods-table').getByRole('row').nth(1).getByRole('cell').last()).toHaveText('40 / 40');

  await page.goto('/academic-setup/free-periods');
  const dayOptions = page.locator('select[name="day"] option');
  await expect(dayOptions).toHaveText(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']);

  await page.goto('/academic-setup/attendance-policy');
  await expect(page.getByRole('link', { name: 'School timings', exact: true })).toBeVisible();
});
