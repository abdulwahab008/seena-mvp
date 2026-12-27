import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';

test('a school moving in sees its three imports in order, with how far each has got', async ({ page }) => {
  const { db, tenantId, campusId, owner, mkUser, runId } = await seedHrTenant('move-school');
  const principal = await mkUser('principal', 'principal');
  await db.from('staff').insert({ tenant_id: tenantId, campus_id: campusId, employee_code: `MV-${runId}`, cnic: '42101-5550001-1', gender: 'female', full_name: 'No Login Yet', doj: '2020-01-01' });

  await signInAs(page, owner.email);
  await page.goto('/onboarding');
  await page.getByRole('link', { name: /Bring your staff, students and fee balances over/ }).click();
  await expect(page).toHaveURL(/\/onboarding\/move$/);

  const staff = page.getByTestId('move-step-staff');
  await expect(staff.getByTestId('move-step-count')).toContainText(/[1-9]\d* staff on this campus/);
  await expect(staff.getByRole('link', { name: 'Import staff' })).toHaveAttribute('href', '/staff/import');
  await expect(page.getByTestId('move-step-students').getByTestId('move-step-count')).toContainText('0 students enrolled');
  await expect(page.getByTestId('move-step-dues').getByRole('link', { name: 'Bring over dues' })).toHaveAttribute('href', '/fees/opening-balances');
  await expect(page.getByTestId('move-no-login')).toContainText('staff have no login yet');
  const template = await page.request.get('/fees/opening-balances/template');
  expect(await template.text()).toContain('GR number,Amount owed');

  // A principal runs the first two steps; previous dues are for the owner or accountant.
  await page.context().clearCookies();
  await signInAs(page, principal.email);
  await page.goto('/onboarding/move');
  await expect(page.getByTestId('move-step-dues')).toContainText('The owner or accountant does this step.');
  await expect(page.getByTestId('move-step-dues').getByRole('link', { name: 'Bring over dues' })).toHaveCount(0);
});
