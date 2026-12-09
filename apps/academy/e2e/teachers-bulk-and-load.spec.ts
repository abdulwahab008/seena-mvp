import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';

test('one teacher is given a subject in every section of several classes, and their weekly load shows against the school week', async ({ page }) => {
  const { db, tenantId: tenant_id, campusId: campus_id, mkUser, owner, runId } = await seedHrTenant('teach-bulk');
  await mkUser('sana', 'subject_teacher', { staff: {} });
  const { data: session } = await db.from('academic_session').select('id').eq('tenant_id', tenant_id).limit(1).single();
  const { data: levels } = await db.from('class_level').select('id, code').eq('tenant_id', tenant_id).in('code', ['6', '7']);
  const sections = levels!.flatMap((l) => ['A', 'B'].map((name) => ({ tenant_id, campus_id, session_id: session!.id, class_level_id: l.id, name, capacity: 30 })));
  const { error: e1 } = await db.from('class_section').insert(sections);
  if (e1) throw new Error(e1.message);
  const { data: eng, error: e2 } = await db.from('subject').insert({ tenant_id, code: `EN${runId}`.slice(0, 10), name_en: 'English' }).select('id').single();
  if (e2) throw new Error(e2.message);
  const { error: e3 } = await db
    .from('class_subject')
    .insert(levels!.map((l) => ({ tenant_id, campus_id, session_id: session!.id, class_level_id: l.id, subject_id: eng!.id, weekly_periods: 3 })));
  if (e3) throw new Error(e3.message);
  // A two-period day on five school days: a ten-period week.
  await db.from('campus').update({ working_days: [1, 2, 3, 4, 5] }).eq('id', campus_id);
  const { data: bell } = await db.from('bell_template').insert({ tenant_id, campus_id, shift: 'MORNING', code: 'STD', name: 'Standard', is_default: true }).select('id').single();
  await db.from('bell_period').insert([1, 2].map((n) => ({ bell_template_id: bell!.id, segment_ordinal: n, period_no: n, kind: 'TEACHING', start_time: `0${7 + n}:00`, end_time: `0${7 + n}:40` })));

  await signInAs(page, owner.email);
  await page.goto('/academic-setup/timetable-teachers');
  await expect(page.getByTestId('teacher-load-sana-user')).toContainText('0 periods');

  await page.getByText('One teacher for a subject in many classes').click();
  const bulk = page.getByTestId('bulk-assign');
  await bulk.getByLabel('Teacher').selectOption({ label: 'sana user' });
  await bulk.getByLabel('Subject').selectOption({ label: 'English' });
  await bulk.getByLabel('Class 6').check();
  await bulk.getByLabel('Class 7').check();
  await bulk.getByTestId('bulk-assign-save').click();
  await expect(page.getByText('sana user teaches English in 4 sections.')).toBeVisible();

  // Four sections of three periods is twelve, more than the ten-period week.
  const chip = page.getByTestId('teacher-load-sana-user');
  await expect(chip).toContainText('12 periods');
  await expect(chip).toHaveAttribute('title', 'More periods than the school week has');

  // She only comes in on Tuesdays and Wednesdays.
  await page.getByTestId('teacher-days-sana-user').click();
  const dialog = page.getByRole('dialog');
  for (const d of ['Monday', 'Thursday', 'Friday']) await dialog.getByRole('button', { name: d }).click();
  await page.getByTestId('save-teacher-days').click();
  await expect(page.getByText("sana user's days saved.")).toBeVisible();
  await expect(page.getByTestId('teacher-days-sana-user')).toHaveText('Tue, Wed');

  // Switching class with an unsaved change asks first.
  await page.getByLabel('Teacher for English').selectOption('');
  page.once('dialog', (d) => d.dismiss());
  await page.getByTestId('grid-section').selectOption({ index: 1 });
  await expect(page.getByLabel('Teacher for English')).toHaveValue('');
});
