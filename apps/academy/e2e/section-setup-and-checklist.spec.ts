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
