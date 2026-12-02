import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';

test('typing a section capacity after clearing the box gives 30, not 030', async ({ page }) => {
  const { owner } = await seedHrTenant('section-capacity');
  await signInAs(page, owner.email);
  await page.goto('/academic-setup/classes-sections');

  await page.getByTestId('add-section-to-1').click();
  const capacity = page.getByTestId('input-section-capacity');
  await capacity.press('ControlOrMeta+a');
  await capacity.press('Backspace');
  await expect(capacity).toHaveValue('');
  await capacity.pressSequentially('30');
  await expect(capacity).toHaveValue('30');

  await page.getByTestId('input-section-name').fill('C');
  await page.getByRole('dialog').getByRole('button', { name: 'Create Section', exact: true }).click();
  await expect(page.getByText('Section C created.')).toBeVisible();
  await expect(page.getByText('0 / 30').first()).toBeVisible();
});
