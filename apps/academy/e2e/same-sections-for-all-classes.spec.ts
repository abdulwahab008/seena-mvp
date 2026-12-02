import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';

test('an owner gives several classes the same sections in one go, and running it again adds nothing', async ({ page }) => {
  const { owner } = await seedHrTenant('same-sections');
  await signInAs(page, owner.email);
  await page.goto('/academic-setup/classes-sections');

  await page.getByTestId('same-sections-btn').click();
  const form = page.getByTestId('same-sections-form');
  await form.getByRole('button', { name: 'A, B, C, D', exact: true }).click();
  await expect(form.getByTestId('same-sections-names')).toHaveValue('A, B, C, D');
  await form.getByRole('button', { name: 'None' }).click();
  await form.getByRole('checkbox', { name: 'Class 1', exact: true }).check();
  await form.getByRole('checkbox', { name: 'Class 2', exact: true }).check();
  await expect(form.getByTestId('same-sections-summary')).toHaveText('8 new sections across 2 classes');
  await page.screenshot({ path: '/private/tmp/claude-501/-Users-apple--claude-spares-spare-XZmcF4/d709385a-2a46-46c7-be60-b2257a87c709/scratchpad/same-sections.png' });
  await form.getByTestId('same-sections-submit').click();
  await expect(page.getByText('Created 8 sections.')).toBeVisible();

  // The two classes now have A to D, so the same choice adds nothing.
  await page.getByTestId('same-sections-btn').click();
  await form.getByRole('button', { name: 'None' }).click();
  await form.getByRole('checkbox', { name: /^Class 1(?!\d)/ }).check();
  await form.getByTestId('same-sections-names').fill('A, B, C, D');
  await expect(form.getByTestId('same-sections-summary')).toHaveText('0 new sections across 1 class');
  await expect(form.getByTestId('same-sections-submit')).toBeDisabled();
});
