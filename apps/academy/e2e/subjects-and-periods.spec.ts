import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs, userClient } from './support/hr-seed';

test('an owner starts stages from the national scheme, makes them their own, and fills every class from them', async ({ page }) => {
  const { owner } = await seedHrTenant('subjects-periods');
  await signInAs(page, owner.email);
  await page.goto('/academic-setup/curriculum');

  // The timetable's pages are tabs of one Academics item, in setup order.
  const tabs = page.getByRole('navigation', { name: 'Timetable pages' });
  // Four in the row with the open page, the rest one click away under More.
  await expect(tabs.getByRole('link')).toHaveText(['School Timings', 'Subjects & Periods', 'Teachers', 'Timetable']);
  await expect(tabs.getByTestId('section-tabs-more')).toBeVisible();
  await tabs.getByTestId('section-tabs-more').locator('summary').click();
  await expect(tabs.getByRole('link')).toHaveText(['School Timings', 'Subjects & Periods', 'Teachers', 'Timetable', 'Substitutions', 'Free Teachers & Rooms', 'Print', 'My Timetable']);
  await tabs.getByTestId('section-tabs-more').locator('summary').click();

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
  await expect(stage('Class 9').getByText(/in the same elective group/)).toBeVisible();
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
  // Quick fill starts closed once the table has numbers.
  await panel.locator('summary', { hasText: 'Quick fill' }).click();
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
      ...(bucket ? { p_is_compulsory: false, p_elective_bucket: bucket, p_choose_n: 1, p_max_marks: 75 } : {}),
    });
  await map(await subject('ENG', 'English'), 5);
  // Students take Biology (3 a week) or Computer (2 a week), side by side: 3 periods of the week.
  const bio = await subject('BIO', 'Biology');
  await map(bio, 3, 1);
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
  await expect(row.getByTestId('elective-group')).toHaveText(['Elective 1', 'Elective 1']);

  // Changing an elective's number keeps it in its group, with its marks.
  await row.getByRole('spinbutton', { name: 'Class 9 Biology periods a week' }).fill('4');
  await expect(row.getByTestId('week-total')).toHaveText(/^9 \/ 36\s*incl\. 4 elective$/);
  await page.getByTestId('save-periods').click();
  await expect(page.getByText('Subjects and periods saved.')).toBeVisible();
  const { data: bioRow } = await db.from('class_subject').select('weekly_periods, is_compulsory, elective_bucket, choose_n, max_marks').eq('class_level_id', class9!.id).eq('subject_id', bio).single();
  expect(bioRow).toEqual({ weekly_periods: 4, is_compulsory: false, elective_bucket: 1, choose_n: 1, max_marks: 75 });
  await page.reload();

  // The same 8 of the real 36 in the class's own panel.
  await page.getByRole('table').getByRole('button', { name: 'Class 9', exact: true }).click();
  await expect(page.getByTestId('curriculum-total')).toHaveText('Periods a week: 9 / 36');
});

test('a stage subject in an elective group fills into each class as an elective', async ({ page }) => {
  const { db, tenantId, owner } = await seedHrTenant('stage-electives');
  const { data: class10 } = await db.from('class_level').select('id').eq('tenant_id', tenantId).eq('code', '10').single();
  const me = await userClient(owner.email);
  const subject = async (code: string, name: string) => (await me.rpc('create_subject', { p_code: code, p_name_en: name })).data as string;
  await subject('ENG', 'English');
  const bio = await subject('BIO', 'Biology');
  await subject('CMP', 'Computer');
  const { data: stageId } = await me.rpc('save_curriculum_stage', { p_name: 'Senior' });
  await me.rpc('set_class_level_stage', { p_class_level_id: class10!.id, p_stage_id: stageId as string });

  await signInAs(page, owner.email);
  await page.goto('/academic-setup/curriculum');
  const stage = page.getByTestId('stages-panel').locator('[data-stage="Senior"]');
  await stage.locator('summary').click();
  for (const [name, n] of [['English', '5'], ['Biology', '3'], ['Computer', '2']] as const) {
    await stage.getByLabel('Add a subject to Senior').selectOption({ label: name });
    await stage.getByRole('spinbutton', { name: `Senior ${name} periods a week` }).fill(n);
  }
  await stage.getByLabel('Who takes Biology in Senior').selectOption({ label: 'Elective group 1' });
  await stage.getByLabel('Who takes Computer in Senior').selectOption({ label: 'Elective group 1' });
  await expect(stage).toContainText('8 periods a week');
  await stage.getByRole('button', { name: 'Save subjects' }).click();
  await expect(page.getByText('Senior subjects saved.')).toBeVisible();
  await expect(stage).toContainText('3 subjects, 8 periods a week');

  await page.reload();
  const table = page.getByTestId('periods-table');
  await table.getByTestId('fill-from-stages').click();
  const row = table.getByRole('row').filter({ has: page.getByRole('cell', { name: 'Class 10', exact: true }) });
  await expect(row.getByTestId('elective-group')).toHaveText(['Elective 1', 'Elective 1']);
  await table.getByTestId('save-periods').click();
  await expect(page.getByText('Subjects and periods saved.')).toBeVisible();
  const { data: bioRow } = await db.from('class_subject').select('weekly_periods, is_compulsory, elective_bucket, choose_n').eq('class_level_id', class10!.id).eq('subject_id', bio).single();
  expect(bioRow).toEqual({ weekly_periods: 3, is_compulsory: false, elective_bucket: 1, choose_n: 1 });
});

test('Science and Arts each get their own subjects on top of the ones every group takes', async ({ page }) => {
  const { db, tenantId, campusId, owner } = await seedHrTenant('group-subjects');
  const { data: session } = await db.from('academic_session').select('id').eq('tenant_id', tenantId).single();
  const { data: class9 } = await db.from('class_level').select('id, ordinal').eq('tenant_id', tenantId).eq('code', '9').single();
  const me = await userClient(owner.email);
  const eng = (await me.rpc('create_subject', { p_code: 'ENG', p_name_en: 'English' })).data as string;
  const phy = (await me.rpc('create_subject', { p_code: 'PHY', p_name_en: 'Physics' })).data as string;
  await me.rpc('upsert_class_subject', { p_campus_id: campusId, p_session_id: session!.id, p_class_level_id: class9!.id, p_subject_id: eng, p_weekly_periods: 5 });
  const { data: science, error } = await me.rpc('create_stream', { p_code: 'SCI', p_name_en: 'Science', p_name_ur: 'سائنس', p_board: 'FBISE', p_applies_from_ordinal: class9!.ordinal });
  if (error) throw error;

  await signInAs(page, owner.email);
  await page.goto('/academic-setup/curriculum');
  await page.getByTestId('group-picker').getByRole('link', { name: 'Science' }).click();
  await expect(page.getByText('Only Science sections study these')).toBeVisible();
  const table = page.getByTestId('periods-table');
  // Classes below 9 have no groups.
  await expect(table.getByRole('cell', { name: 'Class 8', exact: true })).toHaveCount(0);
  const row = table.getByRole('row').filter({ has: page.getByRole('cell', { name: 'Class 9', exact: true }) });
  await expect(row.getByRole('spinbutton', { name: 'Class 9 English periods a week' })).toHaveValue('');
  await row.getByRole('spinbutton', { name: 'Class 9 Physics periods a week' }).fill('6');
  // English (5, everyone) + Physics (6, Science).
  await expect(row.getByTestId('week-total')).toHaveText('11');
  await page.getByTestId('save-periods').click();
  await expect(page.getByText('Subjects and periods saved.')).toBeVisible();

  const { data: rows } = await db.from('class_subject').select('subject_id, stream_id').eq('class_level_id', class9!.id).order('weekly_periods');
  expect(rows).toEqual([
    { subject_id: eng, stream_id: null },
    { subject_id: phy, stream_id: science },
  ]);
  // All students still shows only English for Class 9.
  await page.getByTestId('group-picker').getByRole('link', { name: 'All students' }).click();
  await expect(table.getByRole('spinbutton', { name: 'Class 9 Physics periods a week' })).toHaveValue('');
  await expect(table.getByRole('spinbutton', { name: 'Class 9 English periods a week' })).toHaveValue('5');
});

test("a class's subjects are rescaled to fit its school week, keeping each subject's share", async ({ page }) => {
  const { db, tenantId, campusId, owner } = await seedHrTenant('fit-week');
  const { data: session } = await db.from('academic_session').select('id').eq('tenant_id', tenantId).single();
  const { data: class9 } = await db.from('class_level').select('id').eq('tenant_id', tenantId).eq('code', '9').single();
  const me = await userClient(owner.email);
  const subject = async (code: string, name: string) => (await me.rpc('create_subject', { p_code: code, p_name_en: name })).data as string;
  const map = (subjectId: string, periods: number) =>
    me.rpc('upsert_class_subject', { p_campus_id: campusId, p_session_id: session!.id, p_class_level_id: class9!.id, p_subject_id: subjectId, p_weekly_periods: periods });
  const eng = await subject('ENG', 'English');
  await map(eng, 10);
  await map(await subject('MTH', 'Maths'), 10);
  const urdu = await subject('URD', 'Urdu');
  await map(urdu, 5);
  // Five periods a day, Monday to Saturday: a 30-period week.
  const { data: bell } = await db
    .from('bell_template')
    .insert({ tenant_id: tenantId, campus_id: campusId, shift: 'MORNING', code: 'STD', name: 'Standard', is_default: true })
    .select('id')
    .single();
  await db.from('bell_period').insert(
    [1, 2, 3, 4, 5].map((n) => ({
      bell_template_id: bell!.id, segment_ordinal: n, period_no: n, kind: 'TEACHING',
      start_time: `${String(7 + n).padStart(2, '0')}:00`, end_time: `${String(7 + n).padStart(2, '0')}:40`,
    })),
  );

  await signInAs(page, owner.email);
  await page.goto('/academic-setup/curriculum');
  const row = page.getByTestId('periods-table').getByRole('row').filter({ has: page.getByRole('cell', { name: 'Class 9', exact: true }) });
  await expect(row.getByTestId('week-total')).toHaveText('25 / 30');
  await page.getByTestId('fit-to-week').click();
  await expect(row.getByTestId('week-total')).toHaveText('30 / 30');
  await page.getByTestId('save-periods').click();
  await expect(page.getByText('Subjects and periods saved.')).toBeVisible();
  const { data: rows } = await db.from('class_subject').select('subject_id, weekly_periods').eq('class_level_id', class9!.id);
  expect(rows?.find((r) => r.subject_id === eng)?.weekly_periods).toBe(12);
  expect(rows?.find((r) => r.subject_id === urdu)?.weekly_periods).toBe(6);
  await expect(page.getByTestId('fit-to-week')).toHaveCount(0);
});
