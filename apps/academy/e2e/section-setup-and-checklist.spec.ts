import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';

test("a section's shift, medium and home room change, classes reorder, and the setup checklist ticks off", async ({ page }) => {
  const { db, tenantId: tenant_id, campusId: campus_id, owner } = await seedHrTenant('section-setup');
  const must = async (q: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<{ id: string }> => {
    const { data, error } = await q;
    if (error || !data) throw new Error(error?.message ?? 'no data');
    return data as { id: string };
  };
  const session = await must(db.from('academic_session').select('id').eq('tenant_id', tenant_id).single());
  const level = await must(db.from('class_level').select('id').eq('tenant_id', tenant_id).eq('code', '5').single());
  await must(db.from('class_section').insert({ tenant_id, campus_id, session_id: session.id, class_level_id: level.id, name: 'A', capacity: 30 }).select('id').single());
  await must(db.from('room').insert({ tenant_id, campus_id, code: 'R5', name: 'Room Five', room_type: 'CLASSROOM', capacity: 40 }).select('id').single());

  await signInAs(page, owner.email);
  await page.goto('/academic-setup/timetable');
  const checklist = page.getByTestId('setup-checklist');
  await expect(checklist.getByTestId('setup-step-1')).toHaveAttribute('data-done', 'true');
  await expect(checklist.getByTestId('setup-step-2')).not.toHaveAttribute('data-done', 'true');
  await expect(checklist.getByTestId('setup-step-5')).toContainText('0 of 1 sections have a home room');

  await page.goto('/academic-setup/classes-sections');
  const class5 = page.getByTestId('class-card-5');
  await class5.getByTestId('section-setup-A').click();
  await page.getByTestId('section-shift').selectOption('AFTERNOON');
  await page.getByTestId('section-medium').selectOption('URDU');
  await page.getByTestId('section-homeRoomId').selectOption({ label: 'Room Five (R5)' });
  await page.getByTestId('save-section-setup').click();
  await expect(page.getByText('Section A saved.')).toBeVisible();
  await expect(class5.getByTestId('section-card-A')).toContainText('Afternoon');
  await expect(class5.getByTestId('section-card-A')).toContainText('Urdu medium');
  await expect(class5.getByTestId('section-card-A')).toContainText('Room R5');

  // Class 5 moves up above Class 4.
  const cards = page.locator('[data-testid^="class-card-"]');
  const before = await cards.evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  await class5.getByTestId('move-class-up-5').click();
  await expect
    .poll(async () => (await cards.evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))).indexOf('class-card-5'))
    .toBe(before.indexOf('class-card-5') - 1);

  await page.goto('/academic-setup/timetable');
  await expect(page.getByTestId('setup-checklist').getByTestId('setup-step-5')).toContainText('1 of 1 sections have a home room');
});

test('every section gets a classroom as its home room in one click', async ({ page }) => {
  const { db, tenantId: tenant_id, campusId: campus_id, owner } = await seedHrTenant('rooms-all');
  const { data: session } = await db.from('academic_session').select('id').eq('tenant_id', tenant_id).single();
  const { data: levels } = await db.from('class_level').select('id').eq('tenant_id', tenant_id).in('code', ['3', '4']);
  await db.from('class_section').insert(levels!.flatMap((l) => ['A', 'B'].map((name) => ({ tenant_id, campus_id, session_id: session!.id, class_level_id: l.id, name, capacity: 35 }))));

  await signInAs(page, owner.email);
  await page.goto('/academic-setup/rooms');
  await page.getByRole('button', { name: 'Batch Classrooms' }).click();
  await page.getByTestId('rooms-for-all-sections').click();
  await expect(page.getByText('4 new classrooms for 2 classes. Every section has a home room.')).toBeVisible();

  const { data: homed } = await db.from('class_section').select('home_room_id').eq('campus_id', campus_id).not('home_room_id', 'is', null);
  expect(homed).toHaveLength(4);
});

test('a campus sets its own school day for a class and hides a class it does not teach', async ({ page }) => {
  const { db, tenantId, campusId, owner } = await seedHrTenant('campus-classes');
  const { data: c1 } = await db.from('class_level').select('id').eq('tenant_id', tenantId).eq('code', '1').single();
  await db.from('class_level').update({ last_period: 6 }).eq('id', c1!.id);

  await signInAs(page, owner.email);
  await page.goto('/academic-setup/classes-sections');
  await page.getByTestId('day-end-1').click();
  await page.getByTestId('select-last-period').selectOption('4');
  await page.getByTestId('save-last-period').click();
  await expect(page.getByText('Class 1 goes home after period 4.')).toBeVisible();
  const { data: row } = await db.from('campus_class_level').select('last_period, is_offered').eq('campus_id', campusId).eq('class_level_id', c1!.id).single();
  expect(row).toEqual({ last_period: 4, is_offered: true });
  // The school-wide setting is left for other campuses.
  const { data: level } = await db.from('class_level').select('last_period').eq('id', c1!.id).single();
  expect(level?.last_period).toBe(6);

  await page.getByTestId('hide-class-12').click();
  await expect(page.getByTestId('class-card-12')).toHaveCount(0);
  await expect(page.getByTestId('hidden-classes')).toContainText('Class 12');
  await page.goto('/academic-setup/curriculum');
  await expect(page.getByTestId('periods-table').getByRole('cell', { name: 'Class 12', exact: true })).toHaveCount(0);

  await page.goto('/academic-setup/classes-sections');
  await page.getByTestId('hidden-classes').getByRole('button', { name: '(teach here)' }).click();
  await expect(page.getByTestId('class-card-12')).toBeVisible();
});

test('the assign-teacher dialog opens on screen and offers logins to teachers who have none', async ({ page }) => {
  const { db, tenantId: tenant_id, campusId: campus_id, owner } = await seedHrTenant('assign-no-login');
  const { data: session } = await db.from('academic_session').select('id').eq('tenant_id', tenant_id).single();
  const { data: level } = await db.from('class_level').select('id').eq('tenant_id', tenant_id).eq('code', '10').single();
  const { data: sec } = await db.from('class_section').insert({ tenant_id, campus_id, session_id: session!.id, class_level_id: level!.id, name: 'A', capacity: 30 }).select('id').single();
  await db.from('staff').insert({ tenant_id, campus_id, employee_code: `NL-${Date.now()}`, cnic: '42101-5550002-1', gender: 'female', full_name: 'No Login Teacher', doj: '2020-01-01', login_role: 'subject_teacher' });

  await signInAs(page, owner.email);
  await page.goto('/academic-setup/classes-sections');
  const assign = page.getByTestId(`assign-teacher-${sec!.id}`);
  await assign.scrollIntoViewIfNeeded();
  await assign.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeInViewport();
  await expect(dialog.getByTestId('teachers-without-login')).toContainText('1 teacher has no login yet');
});
