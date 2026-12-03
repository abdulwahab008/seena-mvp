import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';

test('the owner gives a staff member a username login from their profile, then resets the password', async ({ page }) => {
  const { db, tenantId, campusId, owner } = await seedHrTenant('staff-username');
  const { data: staff, error } = await db
    .from('staff')
    .insert({ tenant_id: tenantId, campus_id: campusId, employee_code: `SU-0042`, cnic: '42101-9876543-5', gender: 'male', full_name: 'Muhammad Abdul Wahab', doj: '2020-01-01', login_role: 'accountant' })
    .select('id')
    .single();
  if (error) throw new Error(error.message);

  await signInAs(page, owner.email);
  await page.goto(`/staff/${staff!.id}`);
  const card = page.getByTestId('login-card');
  await expect(card.getByRole('radio', { name: 'Username and password' })).toHaveAttribute('aria-checked', 'true');
  await expect(card.getByLabel('Username')).toHaveValue('abdul042');
  await card.getByRole('button', { name: 'Create login' }).click();

  const slip = card.getByTestId('login-slip');
  await expect(slip.getByTestId('slip-username')).toHaveText('abdul042');
  const first = (await slip.getByTestId('slip-password').textContent())!.trim();
  await expect(slip.getByRole('link', { name: 'Share on WhatsApp' })).toHaveAttribute('href', /wa\.me.*abdul042/);
  await expect.poll(async () => (await db.from('staff').select('user_id').eq('id', staff!.id).single()).data?.user_id).not.toBeNull();

  await page.reload();
  await expect(card.getByTestId('linked-login')).toContainText('with username abdul042');
  await card.getByTestId('reset-password').click();
  await card.getByRole('button', { name: 'Yes, reset' }).click();
  await expect(card.getByTestId('slip-password')).not.toHaveText(first);
});
