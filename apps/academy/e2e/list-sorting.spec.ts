import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';

// Audit UX-07. Column headings sort the registers that are read in full, the order lives in the
// address, and the staff directory lists every member of staff (it used to stop at 50 names).

test('the staff directory lists every member of staff and sorts by its headings', async ({ page }) => {
  const { db, tenantId, campusId, runId, owner } = await seedHrTenant('list-sorting-staff');
  const staff = Array.from({ length: 60 }, (_, i) => ({
    tenant_id: tenantId,
    campus_id: campusId,
    employee_code: `SORT-${runId}-${i + 1}`,
    cnic: `42101-${String(5000000 + i)}-${i % 10}`,
    gender: 'female' as const,
    contract_type: 'permanent' as const,
    doj: '2020-01-01',
    full_name: `Sorted Teacher ${String(i + 1).padStart(2, '0')}`,
  }));
  expect((await db.from('staff').insert(staff)).error).toBeNull();
  await signInAs(page, owner.email);

  await page.goto('/staff');
  const rows = page.locator('[data-testid^="staff-directory-row-Sorted Teacher"]');
  // All 60, not the first 50 names.
  await expect(rows).toHaveCount(60);
  await expect(rows.first()).toHaveAttribute('data-testid', 'staff-directory-row-Sorted Teacher 01');

  // Name, A to Z, then Z to A, without losing what is shown.
  await page.getByTestId('sort-name').click();
  await expect(page.getByTestId('sort-name').locator('xpath=..')).toHaveAttribute('aria-sort', 'ascending');
  await page.getByTestId('sort-name').click();
  await expect(page.getByTestId('sort-name').locator('xpath=..')).toHaveAttribute('aria-sort', 'descending');
  await expect(rows.first()).toHaveAttribute('data-testid', 'staff-directory-row-Sorted Teacher 60');
  await expect(rows).toHaveCount(60);
});

test('a register read in full sorts by its headings, with the order in the address', async ({ page }) => {
  const { db, tenantId, campusId, owner } = await seedHrTenant('list-sorting-stock');
  const { data: store, error: storeError } = await db.from('inv_store').insert({ tenant_id: tenantId, campus_id: campusId, name: 'Main Store' }).select('id').single();
  expect(storeError).toBeNull();
  const items = [
    { item_code: 'ITEM-2', name: 'Blazer', sale_price: 450000 },
    { item_code: 'ITEM-10', name: 'Socks', sale_price: 30000 },
    { item_code: 'ITEM-1', name: 'Tie', sale_price: 80000 },
  ];
  expect((await db.from('inv_item').insert(items.map((i) => ({ tenant_id: tenantId, category: 'uniform', ...i })))).error).toBeNull();
  expect(store).not.toBeNull();
  await signInAs(page, owner.email);

  const codes = () => page.getByTestId('stock-row').locator('td:first-child').allInnerTexts();
  await page.goto('/inventory');
  // The usual order is by code, numbers inside a code read by value (ITEM-2 before ITEM-10).
  await expect.poll(codes).toEqual(['ITEM-1', 'ITEM-2', 'ITEM-10']);

  // Price: largest first on the first click, and the order is kept in the address.
  await page.getByTestId('sort-price').click();
  await expect(page).toHaveURL(/sort=-price/);
  await expect.poll(codes).toEqual(['ITEM-2', 'ITEM-1', 'ITEM-10']);
  await page.getByTestId('sort-price').click();
  await expect(page).toHaveURL(/sort=price/);
  await expect.poll(codes).toEqual(['ITEM-10', 'ITEM-1', 'ITEM-2']);

  // A column the page does not offer falls back to the usual order.
  await page.goto('/inventory?sort=-tenant_id');
  await expect.poll(codes).toEqual(['ITEM-1', 'ITEM-2', 'ITEM-10']);
});
