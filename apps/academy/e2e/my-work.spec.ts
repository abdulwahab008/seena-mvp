import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';

test("a teacher sees their own attendance and training on My work, and nobody else's", async ({ page }) => {
  const { db, tenantId, campusId, mkUser, owner } = await seedHrTenant('my-work');
  const teacher = await mkUser('teacher', 'subject_teacher', { staff: {} });
  const colleague = await mkUser('colleague', 'subject_teacher', { staff: {} });
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });

  const { error: aErr } = await db.from('staff_attendance').insert([
    { tenant_id: tenantId, campus_id: campusId, staff_id: teacher.staffId!, att_date: today, status: 'late', source: 'manual', marked_by: owner.userId },
    { tenant_id: tenantId, campus_id: campusId, staff_id: colleague.staffId!, att_date: today, status: 'absent', source: 'manual', marked_by: owner.userId },
  ]);
  if (aErr) throw new Error(aErr.message);
  const { data: program, error: pErr } = await db
    .from('training_program')
    .insert({ tenant_id: tenantId, campus_id: campusId, title: 'Child safeguarding', held_on: today, hours: 6, created_by: owner.userId })
    .select('id')
    .single();
  if (pErr) throw new Error(pErr.message);
  await db.from('training_attendance').insert({ tenant_id: tenantId, campus_id: campusId, program_id: program!.id, staff_id: teacher.staffId! });

  await signInAs(page, teacher.email);
  await page.goto('/my-work');
  const attendance = page.getByTestId('my-attendance');
  await expect(attendance.locator('tbody tr')).toHaveCount(1);
  await expect(attendance.locator('tbody')).toContainText('Late');
  await expect(page.getByTestId('my-training')).toContainText('Child safeguarding');
  await expect(page.getByTestId('my-training')).toContainText('6');
  await expect(page.getByTestId('my-week')).toBeVisible();
  await expect(page.getByTestId('my-appraisal')).toContainText('Nothing yet');
});
