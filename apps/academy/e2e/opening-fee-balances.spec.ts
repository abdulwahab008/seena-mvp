import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';

test('the owner brings over what each student owed in the old system, and a second upload bills nobody twice', async ({ page }) => {
  const { db, tenantId, campusId, owner, runId } = await seedHrTenant('opening-dues');
  const { data: session } = await db.from('academic_session').select('id').eq('tenant_id', tenantId).eq('is_current', true).limit(1).single();
  const { data: level } = await db.from('class_level').select('id').eq('tenant_id', tenantId).eq('code', '3').single();
  const { data: section, error: e1 } = await db
    .from('class_section')
    .insert({ tenant_id: tenantId, campus_id: campusId, session_id: session!.id, class_level_id: level!.id, name: 'A', capacity: 40 })
    .select('id')
    .single();
  if (e1) throw new Error(e1.message);
  for (const [gr, name] of [[`D1-${runId}`, 'Hira'], [`D2-${runId}`, 'Omar']] as const) {
    const { data: student, error } = await db.from('student').insert({ tenant_id: tenantId, campus_id: campusId, gr_number: gr, name_en: name, father_name_en: 'Father', dob: '2015-05-05', gender: 'female' }).select('id').single();
    if (error) throw new Error(error.message);
    await db.from('enrolment').insert({ tenant_id: tenantId, campus_id: campusId, session_id: session!.id, student_id: student!.id, class_level_id: level!.id, section_id: section!.id });
  }
  const csv = ['GR number,Amount owed', `D1-${runId},"12,500"`, `D2-${runId},0`, `NOPE-${runId},800`].join('\n');

  await signInAs(page, owner.email);
  await page.goto('/fees/opening-balances');
  await page.getByTestId('balance-file').setInputFiles({ name: 'dues.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.getByTestId('check-balances').click();
  await expect(page.getByTestId('balance-summary')).toContainText('1 student owes PKR 12,500 · 1 skipped');
  await expect(page.getByTestId('balance-problems')).toContainText(`Row 4 (NOPE-${runId}): No student with this GR number`);

  await page.getByTestId('import-balances').click();
  await expect(page.getByTestId('balance-result')).toContainText('Brought over 1 balance totalling PKR 12,500');
  const { data: challans } = await db.from('fee_challan').select('net_paisa, status, student:student_id(gr_number)').eq('tenant_id', tenantId);
  expect(challans).toEqual([{ net_paisa: 1_250_000, status: 'unpaid', student: { gr_number: `D1-${runId}` } }]);

  // The same file again: Hira already has her previous dues, so nothing is ready.
  await page.getByTestId('balance-file').setInputFiles({ name: 'dues.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.getByTestId('check-balances').click();
  await expect(page.getByTestId('balance-problems')).toContainText('Already has previous dues brought over.');
  await expect(page.getByTestId('import-balances')).toBeDisabled();
});
