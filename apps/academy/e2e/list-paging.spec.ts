import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';

// Audit UX-07. A list is no longer cut at a fixed number: it is read 50 rows to a page with its
// true total, a page past the end shows the last page, two lists on one screen page on their own,
// and what is counted (here: unread notifications) is counted over everything, not one page.

test('a long list pages with its true total, and two lists on one screen page separately', async ({ page }) => {
  const { db, tenantId, owner } = await seedHrTenant('list-paging');
  // 120 open tasks, due one a day, and 60 contacts.
  const tasks = Array.from({ length: 120 }, (_, i) => ({
    tenant_id: tenantId,
    title: `Task ${String(i + 1).padStart(3, '0')}`,
    due_on: new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10),
  }));
  const contacts = Array.from({ length: 60 }, (_, i) => ({ tenant_id: tenantId, name: `Contact ${String(i + 1).padStart(2, '0')}`, category: 'vendor' }));
  expect((await db.from('team_task').insert(tasks)).error).toBeNull();
  expect((await db.from('office_contact').insert(contacts)).error).toBeNull();
  await signInAs(page, owner.email);

  await page.goto('/office');
  const taskPager = page.getByTestId('pager').first();
  await expect(taskPager.getByTestId('pager-range')).toHaveText('Showing 1–50 of 120 open tasks, soonest due first · page 1 of 3');
  await expect(page.getByTestId('team-task')).toHaveCount(50);
  await expect(page.getByTestId('team-task').first()).toContainText('Task 001');
  const contactPager = page.getByTestId('pager').nth(1);
  await expect(contactPager.getByTestId('pager-range')).toHaveText('Showing 1–50 of 60 contacts · page 1 of 2');

  // The tasks move to page 2; the contacts stay where they were.
  await taskPager.getByRole('link', { name: 'Next' }).click();
  await expect(page).toHaveURL(/tpage=2/);
  await expect(page.getByTestId('pager').first().getByTestId('pager-range')).toHaveText('Showing 51–100 of 120 open tasks, soonest due first · page 2 of 3');
  await expect(page.getByTestId('team-task').first()).toContainText('Task 051');
  await expect(page.getByTestId('office-contact').first()).toContainText('Contact 01');

  // Then the contacts to their page 2, keeping the tasks on theirs.
  await page.getByTestId('pager').nth(1).getByRole('link', { name: 'Next' }).click();
  await expect(page).toHaveURL(/tpage=2/);
  await expect(page).toHaveURL(/cpage=2/);
  await expect(page.getByTestId('office-contact')).toHaveCount(10);
  await expect(page.getByTestId('team-task').first()).toContainText('Task 051');

  // An old link to a page that no longer exists shows the last page, not an empty list.
  await page.goto('/office?tpage=9');
  await expect(page.getByTestId('pager').first().getByTestId('pager-range')).toHaveText('Showing 101–120 of 120 open tasks, soonest due first · page 3 of 3');
  await expect(page.getByTestId('team-task')).toHaveCount(20);

  // Searching the contacts starts their list again at page 1.
  await page.goto('/office?cpage=2');
  await page.getByLabel('Search contacts').fill('Contact 0');
  await page.getByLabel('Search contacts').press('Enter');
  await expect(page.getByTestId('office-contact')).toHaveCount(9);
  await expect(page).not.toHaveURL(/cpage=/);
});

test('mark all as read counts every unread notification, not one page of them', async ({ page }) => {
  const { db, tenantId, owner } = await seedHrTenant('list-paging-notes');
  // 70 notifications, all read but the oldest; that one is on page 2.
  const rows = Array.from({ length: 70 }, (_, i) => ({
    tenant_id: tenantId,
    user_id: owner.userId,
    kind: 'report_ready',
    title: `Notice ${String(i + 1).padStart(2, '0')}`,
    created_at: new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString(),
    read_at: i === 0 ? null : new Date(Date.UTC(2026, 10, 2)).toISOString(),
  }));
  expect((await db.from('user_notification').insert(rows)).error).toBeNull();
  await signInAs(page, owner.email);

  await page.goto('/notifications');
  await expect(page.getByTestId('pager-range')).toHaveText('Showing 1–50 of 70 notifications · page 1 of 2');
  // Nothing on this page is unread, and the button is still offered for the one on page 2.
  await expect(page.getByTestId('mark-all-read')).toBeVisible();
});
