import { test, expect, type Locator } from '@playwright/test';
import { seedFeesTenant, SEED_PASSWORD } from './support/fees-seed';

// Audit UX-08, third pass: a form built on plain state shows each of its action's messages under
// the field it is about, marks that field, puts the cursor on the first, and drops a message once
// its field is changed. A refusal that is about no single field stays on the line under the form.

/** The message tied to a field by aria-describedby, or null when it has none. */
async function messageOf(field: Locator): Promise<string | null> {
  const ids = ((await field.getAttribute('aria-describedby')) ?? '').split(' ').filter((id) => id.endsWith('-error'));
  if (ids.length === 0) return null;
  return field.page().locator(`[id="${ids[0]}"]`).textContent();
}

test('the vehicle document form puts each message under its field', async ({ page }) => {
  test.setTimeout(120000);
  const { email } = await seedFeesTenant(0, 'fieldmsg-e2e');
  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(SEED_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/login/);

  await page.goto('/transport/fleet');
  await page.waitForLoadState('networkidle');
  const form = page.getByTestId('vehicle-form');
  await form.getByLabel(/Registration no/).fill('LEB-7788');
  await form.getByLabel(/Seats/).fill('30');
  await page.getByTestId('vehicle-form-submit').click();
  await expect(page.getByTestId('vehicle-row')).toHaveCount(1);

  const doc = page.getByTestId('document-form');
  const vehicle = doc.getByLabel(/Vehicle/);
  const expires = doc.getByLabel(/Expires on/);
  await page.getByTestId('document-form-submit').click();

  // Two problems, each under its own field, and nothing left for the line under the form.
  await expect(vehicle).toHaveAttribute('aria-invalid', 'true');
  expect(await messageOf(vehicle)).toBe('Choose an option from the list');
  await expect(expires).toHaveAttribute('aria-invalid', 'true');
  expect(await messageOf(expires)).toBe('Choose a date');
  await expect(page.getByTestId('document-form-error')).toHaveCount(0);
  await expect(vehicle).toBeFocused();

  // Choosing a vehicle drops its message; the date's stays until the date is given.
  await vehicle.selectOption({ label: 'LEB-7788' });
  await expect(vehicle).not.toHaveAttribute('aria-invalid', 'true');
  expect(await messageOf(vehicle)).toBeNull();
  expect(await messageOf(expires)).toBe('Choose a date');

  await expires.fill('2027-07-01');
  expect(await messageOf(expires)).toBeNull();
  await page.getByTestId('document-form-submit').click();
  await expect(page.getByText('Document recorded.')).toBeVisible();
});
