import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs, userClient } from './support/hr-seed';

test('an owner starts stages from the national scheme, makes them their own, and fills every class from them', async ({ page }) => {
  const { owner } = await seedHrTenant('subjects-periods');
  await signInAs(page, owner.email);
  await page.goto('/academic-setup/curriculum');

  // The timetable's pages are tabs of one Academics item, in setup order.
  const tabs = page.getByRole('navigation', { name: 'Timetable pages' });
  await expect(tabs.getByRole('link')).toHaveText(['School Timings', 'Subjects & Periods', 'Teachers', 'Timetable', 'Substitutions', 'Free Teachers & Rooms', 'Print', 'My Timetable']);

  const panel = page.getByTestId('stages-panel');
  await panel.getByTestId('start-national-scheme').click();
  await expect(page.getByText(/Stages made from the national scheme/)).toBeVisible();
  await expect(panel.getByTestId('stage-card')).toHaveCount(6);
  // Each stage opens from its one-line summary.
  const stage = (name: string) => panel.locator(`[data-stage="${name}"]`);
  const open = (name: string) => stage(name).locator('summary').click();
  await expect(stage('Classes 4–5')).toContainText('Class 4, Class 5 · 9 subjects, 40 periods a week');

  // Rename a stage.
  await open('Classes 1–3');
  await stage('Classes 1–3').getByRole('textbox').fill('Junior School');
  await stage('Classes 1–3').getByRole('button', { name: 'Rename' }).click();
  await expect(stage('Junior School')).toBeVisible();

  // Class 9 drops Biology.
  await open('Class 9');
  await stage('Class 9').getByRole('button', { name: 'Remove Biology from Class 9' }).click();
  await stage('Class 9').getByRole('button', { name: 'Save subjects' }).click();
  await expect(page.getByText('Class 9 subjects saved.')).toBeVisible();

  // A stage of the school's own for Class 11, with English.
  await panel.getByRole('textbox', { name: 'New stage name' }).fill('Senior School');
  await panel.getByRole('button', { name: 'Add stage' }).click();
  await expect(stage('Senior School')).toContainText('No classes yet');
  await open('Senior School');
  await stage('Senior School').getByRole('button', { name: 'Class 11' }).click();
  await expect(stage('Senior School').getByRole('button', { name: 'Class 11' })).toHaveAttribute('aria-pressed', 'true');
  await stage('Senior School').getByLabel('Add a subject to Senior School').selectOption({ label: 'English' });
  await stage('Senior School').getByRole('spinbutton', { name: 'Senior School English periods a week' }).fill('5');
  await stage('Senior School').getByRole('button', { name: 'Save subjects' }).click();
  await expect(page.getByText('Senior School subjects saved.')).toBeVisible();

  await page.reload();
  const table = page.getByTestId('periods-table');
  await table.getByTestId('fill-from-stages').click();
  const cell = (cls: string, subject: string) => table.getByRole('spinbutton', { name: `${cls} ${subject} periods a week`, exact: true });
  await expect(cell('Class 5', 'Drawing')).toHaveValue('2');
  await expect(cell('Class 7', 'Drawing')).toHaveValue('');
  await expect(cell('Class 9', 'Physics')).toHaveValue('6');
  await expect(cell('Class 9', 'Biology')).toHaveValue('');
  await expect(cell('Class 10', 'Biology')).toHaveValue('6');
  await expect(cell('Class 11', 'English')).toHaveValue('5');
  await expect(cell('Class 12', 'English')).toHaveValue('');

  await cell('Class 1', 'English').fill('7');
  await table.getByTestId('save-periods').click();
  await expect(page.getByText('Subjects and periods saved.')).toBeVisible();
  await page.reload();
  await expect(cell('Class 1', 'English')).toHaveValue('7');
  await expect(cell('Class 11', 'English')).toHaveValue('5');

  // Deleting a stage keeps its classes' subjects; the class is just no longer in a stage.
  await open('Senior School');
  await stage('Senior School').getByRole('button', { name: 'Delete stage' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete stage' }).click();
  await expect(page.getByText('Senior School deleted.')).toBeVisible();
  await expect(panel.getByTestId('stage-card')).toHaveCount(6);
  await expect(cell('Class 11', 'English')).toHaveValue('5');
});

test('an elective group counts once in the week totals, by its subject with the most periods', async ({ page }) => {
  const { db, tenantId, campusId, owner } = await seedHrTenant('elective-total');
  const { data: session } = await db.from('academic_session').select('id').eq('tenant_id', tenantId).single();
  const { data: class9 } = await db.from('class_level').select('id').eq('tenant_id', tenantId).eq('code', '9').single();
  const me = await userClient(owner.email);
  const subject = async (code: string, name: string) => (await me.rpc('create_subject', { p_code: code, p_name_en: name })).data as string;
  const map = (subjectId: string, periods: number, bucket?: number) =>
    me.rpc('upsert_class_subject', {
      p_campus_id: campusId, p_session_id: session!.id, p_class_level_id: class9!.id, p_subject_id: subjectId, p_weekly_periods: periods,
      ...(bucket ? { p_is_compulsory: false, p_elective_bucket: bucket, p_choose_n: 1 } : {}),
    });
  await map(await subject('ENG', 'English'), 5);
  // Students take Biology (3 a week) or Computer (2 a week), side by side: 3 periods of the week.
  await map(await subject('BIO', 'Biology'), 3, 1);
  await map(await subject('CMP', 'Computer'), 2, 1);
  // Six periods a day, Monday to Saturday: a 36-period week.
  const { data: bell } = await db
    .from('bell_template')
    .insert({ tenant_id: tenantId, campus_id: campusId, shift: 'MORNING', code: 'STD', name: 'Standard', is_default: true })
    .select('id')
    .single();
  await db.from('bell_period').insert(
    [1, 2, 3, 4, 5, 6].map((n) => ({
      bell_template_id: bell!.id, segment_ordinal: n, period_no: n, kind: 'TEACHING',
      start_time: `${String(7 + n).padStart(2, '0')}:00`, end_time: `${String(7 + n).padStart(2, '0')}:40`,
    })),
  );

  await signInAs(page, owner.email);
  await page.goto('/academic-setup/curriculum');
  const row = page.getByTestId('periods-table').getByRole('row').filter({ has: page.getByRole('cell', { name: 'Class 9', exact: true }) });
  await expect(row.getByTestId('week-total')).toHaveText(/^8 \/ 36\s*incl\. 3 elective$/);

  // The same 8 of the real 36 under More options.
  await page.getByText('More options: electives').click();
  await page.getByTestId('curriculum-class-trigger').click();
  await page.getByRole('option', { name: 'Class 9', exact: true }).click();
  await expect(page.getByTestId('curriculum-total')).toHaveText('Total weekly periods: 8 / 36');
});
