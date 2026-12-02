import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';

test('an owner renames a section, cannot reuse a taken name, deletes an empty section, and cannot delete one that has had students', async ({ page }) => {
  const { db, tenantId: tenant_id, campusId: campus_id, runId, owner } = await seedHrTenant('section-rename-delete');
  const must = async (q: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<{ id: string }> => {
    const { data, error } = await q;
    if (error || !data) throw new Error(error?.message ?? 'no data');
    return data as { id: string };
  };
  const session = await must(db.from('academic_session').select('id').eq('tenant_id', tenant_id).single());
  const level = await must(db.from('class_level').select('id').eq('tenant_id', tenant_id).eq('code', '5').single());
  const base = { tenant_id, campus_id, session_id: session.id, class_level_id: level.id };
  const a = await must(db.from('class_section').insert({ ...base, name: 'A', capacity: 30 }).select('id').single());
  await must(db.from('class_section').insert({ ...base, name: 'B', capacity: 30 }).select('id').single());
  await must(db.from('class_section').insert({ ...base, name: 'C', capacity: 30 }).select('id').single());
  const student = await must(db.from('student').insert({ tenant_id, campus_id, gr_number: `SR-${runId}`, name_en: 'Sara Ahmed', dob: '2015-01-01', gender: 'female', status: 'active' }).select('id').single());
  await must(db.from('enrolment').insert({ ...base, section_id: a.id, student_id: student.id }).select('id').single());

  await signInAs(page, owner.email);
  await page.goto('/academic-setup/classes-sections');
  const class5 = page.getByTestId('class-card-5');

  // Rename B to Blue.
  await class5.getByTestId('rename-section-B').click();
  await page.getByRole('dialog').getByLabel('Section name', { exact: true }).fill('Blue');
  await page.getByTestId('save-section-name').click();
  await expect(page.getByText('Section renamed to BLUE.')).toBeVisible();
  await expect(class5.getByTestId('section-card-BLUE')).toBeVisible();

  // A name the class already has is refused.
  await class5.getByTestId('rename-section-C').click();
  await page.getByRole('dialog').getByLabel('Section name', { exact: true }).fill('blue');
  await page.getByTestId('save-section-name').click();
  await expect(page.getByText('This class already has a section named BLUE.')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  // An empty section is deleted.
  await class5.getByTestId('delete-section-C').click();
  await page.getByTestId('confirm-delete-section').click();
  await expect(page.getByText('Section C deleted.')).toBeVisible();
  await expect(class5.getByTestId('section-card-C')).toHaveCount(0);

  // A section that has had a student is kept.
  await class5.getByTestId('delete-section-A').click();
  await page.getByTestId('confirm-delete-section').click();
  await expect(page.getByText(/This section has had students, so it cannot be deleted/)).toBeVisible();
  await expect(class5.getByTestId('section-card-A')).toBeVisible();
});
