import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';

// Audit UX-08: a GR number box names the student before the form is sent, and a name can be
// typed where the number is not known. The lookup reads with the signed-in person's own access.
test('a GR number box names the student, finds one by name, and never shows another school', async ({ page }) => {
  const { db, tenantId: tenant_id, campusId: campus_id, runId, owner } = await seedHrTenant('gr-lookup-e2e');
  const must = async (q: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<{ id: string }> => {
    const { data, error } = await q;
    if (error || !data) throw new Error(error?.message ?? 'no data');
    return data as { id: string };
  };
  const session = await must(db.from('academic_session').select('id').eq('tenant_id', tenant_id).single());
  const level = await must(db.from('class_level').select('id').eq('tenant_id', tenant_id).eq('code', '5').single());
  const base = { tenant_id, session_id: session.id, class_level_id: level.id };
  const section = await must(db.from('class_section').insert({ ...base, campus_id, name: 'A', capacity: 30 }).select('id').single());
  const mkStudent = (tid: string, cid: string, gr: string, name: string) =>
    must(db.from('student').insert({ tenant_id: tid, campus_id: cid, gr_number: gr, name_en: name, dob: '2015-01-01', gender: 'female', status: 'active' }).select('id').single());
  const zara = await mkStudent(tenant_id, campus_id, `Z-${runId}`, `Zara Qamar ${runId}`);
  await mkStudent(tenant_id, campus_id, `Y-${runId}`, `Zainab Yusuf ${runId}`);
  await must(db.from('enrolment').insert({ ...base, campus_id, section_id: section.id, student_id: zara.id }).select('id').single());

  // A student of another school, whose GR number and name are typed below.
  const other = await seedHrTenant('gr-lookup-other');
  await mkStudent(other.tenantId, other.campusId, `X-${other.runId}`, `Zoya Other ${other.runId}`);

  await signInAs(page, owner.email);
  await page.goto('/students/vaccinations');
  const box = page.getByLabel('GR number');
  await expect(box).toHaveAttribute('role', 'combobox');

  // The exact number: the line under the box names her and her class.
  await box.fill(`Z-${runId}`);
  await expect(page.getByTestId('vx-gr-who')).toContainText(`Zara Qamar ${runId}`);
  await expect(page.getByTestId('vx-gr-who')).toContainText('A');

  // A name: the students who match are listed, and the keyboard puts the number in the box.
  await box.fill(`zainab yusuf ${runId}`);
  await expect(page.getByTestId(`vx-gr-option-Y-${runId}`)).toBeVisible();
  await expect(page.getByTestId('vx-gr-none')).toContainText('One student matches');
  await box.press('ArrowDown');
  await box.press('Enter');
  await expect(box).toHaveValue(`Y-${runId}`);
  await expect(page.getByTestId('vx-gr-who')).toContainText(`Zainab Yusuf ${runId}`);
  await expect(page.getByTestId('vx-gr-who')).toContainText('no current class');
  await expect(page.getByRole('listbox')).toHaveCount(0);

  // The chosen number is what is saved.
  await page.getByLabel('Vaccine').fill('Measles');
  await page.getByLabel('Due on').fill(new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10));
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Vaccination saved.')).toBeVisible();
  await expect(box).toHaveValue('');
  await expect(page.getByTestId('vx-gr-who')).toHaveCount(0);

  // Another school's student is not found, by number or by name.
  await box.fill(`X-${other.runId}`);
  await expect(page.getByTestId('vx-gr-none')).toContainText(`No student has GR number “X-${other.runId}”, and no name matches it.`);
  await box.fill(`Zoya Other ${other.runId}`);
  await expect(page.getByTestId('vx-gr-none')).toContainText('no name matches it');
  await expect(page.getByRole('option')).toHaveCount(0);
});
