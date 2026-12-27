import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';

test('saved terms show on the school year card', async ({ page }) => {
  const { db, tenantId, owner } = await seedHrTenant('session-terms');
  const { data: session } = await db.from('academic_session').select('name, starts_on, ends_on').eq('tenant_id', tenantId).limit(1).single();

  await signInAs(page, owner.email);
  await page.goto('/sessions');
  const card = page.getByTestId(`session-card-${session!.name}`);
  await card.getByRole('button', { name: /terms$/ }).click();
  await card.getByPlaceholder('Term name').fill('1st Term');
  await card.getByTestId('term-starts-0').fill(session!.starts_on);
  await card.getByTestId('term-ends-0').fill(session!.ends_on);
  await card.getByPlaceholder('Weight %').fill('100');
  await card.getByRole('button', { name: 'Save terms' }).click();
  await expect(page.getByText('Terms saved.')).toBeVisible();
  await expect(page.getByTestId(`session-terms-${session!.name}`)).toContainText(`1st Term: ${session!.starts_on} → ${session!.ends_on} · 100%`);
  await expect(card.getByRole('button', { name: 'Edit terms' })).toBeVisible();
});
