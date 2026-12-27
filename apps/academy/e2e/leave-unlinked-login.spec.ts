import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';

test("a teacher whose login has no staff record is told so, and never sees a colleague's leave", async ({ page }) => {
  const { mkUser } = await seedHrTenant('leave-unlinked');
  await mkUser('colleague', 'subject_teacher', { staff: {} });
  const teacher = await mkUser('teacher', 'subject_teacher');
  await signInAs(page, teacher.email);
  await page.goto('/leave');
  await expect(page.getByText("Your login isn't connected to a staff record yet")).toBeVisible();
  await expect(page.getByText('colleague user')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Submit|Apply/ })).toHaveCount(0);
});
