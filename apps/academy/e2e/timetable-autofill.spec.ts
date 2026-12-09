import { test, expect } from '@playwright/test';
import { seedHrTenant, signInAs } from './support/hr-seed';

async function seed() {
  const { db, tenantId: tenant_id, campusId: campus_id, owner, runId } = await seedHrTenant('tt-autofill');
  const one = async (q: PromiseLike<{ data: unknown; error: { message: string } | null }>) => {
    const { data, error } = await q;
    if (error || !data) throw new Error(error?.message ?? 'no data');
    return data as { id: string };
  };
  const session = await one(db.from('academic_session').select('id').eq('tenant_id', tenant_id).single());
  const level = await one(db.from('class_level').select('id').eq('tenant_id', tenant_id).eq('code', '1').single());
  const base = { tenant_id, campus_id, session_id: session.id, class_level_id: level.id, capacity: 30 };
  const secA = await one(db.from('class_section').insert({ ...base, name: 'A' }).select('id').single());
  await one(db.from('class_section').insert({ ...base, name: 'B' }).select('id').single());
  const chem = await one(db.from('subject').insert({ tenant_id, code: `CH${runId}`.slice(0, 10), name_en: 'Chemistry' }).select('id').single());
  await one(db.from('class_subject').insert({ tenant_id, campus_id, session_id: session.id, class_level_id: level.id, subject_id: chem.id, weekly_periods: 3 }).select('id').single());
  const bell = await one(db.from('bell_template').insert({ tenant_id, campus_id, shift: 'MORNING', code: 'STD', name: 'Standard', is_default: true }).select('id').single());
  await db.from('bell_period').insert([1, 2, 3, 4].map((n) => ({ bell_template_id: bell.id, segment_ordinal: n, period_no: n, kind: 'TEACHING', start_time: `0${7 + n}:00`.slice(-5), end_time: `0${7 + n}:40`.slice(-5) })));
  const version = await one(db.from('timetable_version').insert({ tenant_id, campus_id, session_id: session.id, shift: 'MORNING', name: 'Draft', version_no: 1 }).select('id').single());
  return { db, tenant_id, campus_id, session, level, owner, secA, version };
}

test('the timetable fills a section automatically and copies it to another section', async ({ page }) => {
  const { db, campus_id, owner, secA, version } = await seed();
  await signInAs(page, owner.email);
  await page.goto(`/academic-setup/timetable?version=${version.id}&section=${secA.id}`);
  await page.getByRole('button', { name: 'Fill this class only' }).click();
  await expect(page.getByText('Placed 3 periods.')).toBeVisible();

  const { data: sections } = await db.from('class_section').select('id, name').eq('campus_id', campus_id);
  const secB = sections!.find((s) => s.name === 'B')!;
  await page.goto(`/academic-setup/timetable?version=${version.id}&section=${secB.id}`);
  await page.getByLabel("Copy another class's week").selectOption(secA.id);
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(page.getByText('Copied 3 periods.')).toBeVisible();
});

test('every class fills in one click and a period opens in the editor', async ({ page }) => {
  const { owner, secA, version } = await seed();
  await signInAs(page, owner.email);
  await page.goto(`/academic-setup/timetable?version=${version.id}&section=${secA.id}`);

  // Timings and subjects are set, so nothing is flagged as missing.
  await expect(page.getByTestId('timetable-missing')).toHaveCount(0);

  await page.getByTestId('fill-all-classes').click();
  await expect(page.getByText('Placed 6 periods across 2 classes.')).toBeVisible();
  await expect(page.locator('[data-testid^="grid-slot-"]')).toHaveCount(3);

  // Clicking a cell opens it in the editor below the grid.
  await page.getByTestId('grid-cell-6-4').click();
  await expect(page.getByTestId('write-slot-form')).toContainText('Saturday, period 4');
});

test('a published timetable keeps its number of periods, and Fill all leaves the other shift alone', async ({ page }) => {
  const { db, tenant_id, campus_id, session, level, owner, secA, version } = await seed();
  await db.from('class_section').insert({ tenant_id, campus_id, session_id: session.id, class_level_id: level.id, capacity: 30, name: 'PM', shift: 'AFTERNOON' });
  await signInAs(page, owner.email);

  await page.goto(`/academic-setup/timetable?version=${version.id}&section=${secA.id}`);
  await page.getByTestId('fill-all-classes').click();
  // Two morning classes filled; the afternoon class is not part of a morning timetable.
  await expect(page.getByText('Placed 6 periods across 2 classes.')).toBeVisible();

  await db.from('timetable_version').update({ status: 'PUBLISHED', effective_from: '2026-08-01' }).eq('id', version.id);
  await page.goto('/academic-setup/bell-templates');
  const row = page.getByTestId('bell-template-row-STD');
  await row.getByRole('button', { name: 'Edit' }).click();
  await row.getByRole('button', { name: 'Remove' }).last().click();
  await row.getByTestId('save-timing-edit').click();
  await expect(page.getByText('A published timetable uses this timing, so the number of periods cannot change.')).toBeVisible();

  // Times can still change.
  await row.getByRole('button', { name: 'Cancel' }).click();
  await row.getByRole('button', { name: 'Edit' }).click();
  await row.getByLabel('Row 1 ends').fill('08:45');
  await row.getByTestId('save-timing-edit').click();
  await expect(page.getByText('Standard saved.')).toBeVisible();
});

test('a shorter Friday shows only its own periods in the grid', async ({ page }) => {
  const { db, tenant_id, campus_id, owner, secA, version } = await seed();
  // Friday runs on a two-period timing, each period starting a quarter past.
  const { data: fri } = await db.from('bell_template').insert({ tenant_id, campus_id, shift: 'MORNING', code: 'FRI', name: 'Friday', is_default: false }).select('id').single();
  await db.from('bell_period').insert([1, 2].map((n) => ({ bell_template_id: fri!.id, segment_ordinal: n, period_no: n, kind: 'TEACHING', start_time: `0${7 + n}:15`.slice(-5), end_time: `0${7 + n}:55`.slice(-5) })));
  await db.from('bell_calendar_rule').insert({ tenant_id, campus_id, shift: 'MORNING', bell_template_id: fri!.id, weekday: 5 });

  await signInAs(page, owner.email);
  await page.goto(`/academic-setup/timetable?version=${version.id}&section=${secA.id}`);
  await expect(page.getByTestId('grid-cell-5-2')).toContainText('Free');
  await expect(page.getByTestId('grid-cell-5-3')).toHaveAttribute('data-no-period', '');
  await expect(page.getByTestId('grid-cell-5-3')).toHaveAttribute('title', 'Friday has no period 3');
  await expect(page.getByTestId('grid-cell-4-3')).toContainText('Free');
  // Friday's cells show Friday's own times; other days use the row's.
  await expect(page.getByTestId('grid-time-5-1')).toHaveText('08:15–08:55');
  await expect(page.getByTestId('grid-time-4-1')).toHaveCount(0);

  // Clicking it does not open it for editing, as a real period does.
  await page.getByTestId('grid-cell-5-3').click();
  await expect(page.getByTestId('grid-cell-5-3')).not.toHaveClass(/ring-primary/);
  await page.getByTestId('grid-cell-5-2').click();
  await expect(page.getByTestId('grid-cell-5-2')).toHaveClass(/ring-primary/);

  // A lesson already in a period Friday no longer has stays visible, marked, and is counted above the grid.
  const { data: chem } = await db.from('subject').select('id').eq('tenant_id', tenant_id).eq('name_en', 'Chemistry').single();
  await db.from('timetable_slot').insert({ tenant_id, campus_id, timetable_version_id: version.id, section_id: secA.id, weekday: 5, period_no: 4, subject_id: chem!.id });
  await page.reload();
  await expect(page.getByTestId('outside-timing')).toContainText('1 lesson is in a period its day no longer has (Friday 4)');
  await expect(page.getByTestId('grid-cell-5-4')).toContainText('Chemistry');
  await expect(page.getByTestId('grid-cell-5-4')).toHaveClass(/bg-destructive/);
});

test('a class that goes home early has only its own periods, and autofill stops there', async ({ page }) => {
  const { db, owner, level, secA, version } = await seed();
  await signInAs(page, owner.email);

  await page.goto('/academic-setup/classes-sections');
  await page.getByTestId('day-end-1').click();
  await page.getByTestId('select-last-period').selectOption('2');
  await page.getByTestId('save-last-period').click();
  await expect(page.getByTestId('class-card-1')).toContainText('Home after period 2');
  const { data: row } = await db.from('campus_class_level').select('last_period').eq('class_level_id', level.id).single();
  expect(row!.last_period).toBe(2);

  await page.goto(`/academic-setup/timetable?version=${version.id}&section=${secA.id}`);
  await expect(page.getByTestId('grid-cell-1-2')).toBeVisible();
  await expect(page.getByTestId('grid-cell-1-3')).toHaveCount(0);
  await page.getByRole('button', { name: 'Fill this class only' }).click();
  await expect(page.getByText('Placed 3 periods.')).toBeVisible();
  const { data: slots } = await db.from('timetable_slot').select('period_no').eq('section_id', secA.id);
  expect(Math.max(...slots!.map((s) => s.period_no))).toBeLessThanOrEqual(2);
});

test('autofill puts Islamiyat and its alternate Ethics side by side', async ({ page }) => {
  const { db, tenant_id, campus_id, session, level, owner, secA, version } = await seed();
  await db.from('class_subject').delete().eq('class_level_id', level.id);
  const { data: isl } = await db.from('subject').insert({ tenant_id, code: `IS${secA.id.slice(0, 6)}`, name_en: 'Islamiyat' }).select('id').single();
  const { data: eth } = await db.from('subject').insert({ tenant_id, code: `ET${secA.id.slice(0, 6)}`, name_en: 'Ethics', alternate_of_subject_id: isl!.id }).select('id').single();
  await db.from('class_subject').insert(
    [isl!.id, eth!.id].map((subject_id) => ({ tenant_id, campus_id, session_id: session.id, class_level_id: level.id, subject_id, weekly_periods: 2 })),
  );

  await signInAs(page, owner.email);
  await page.goto(`/academic-setup/timetable?version=${version.id}&section=${secA.id}`);
  await page.getByRole('button', { name: 'Fill this class only' }).click();
  await expect(page.getByText('Placed 2 periods.')).toBeVisible();
  const cell = page.locator('[data-testid^="grid-cell-"]', { hasText: 'Islamiyat' }).first();
  await expect(cell).toContainText('Ethics');
  await expect(cell).toContainText('(alternate)');
});

test('the check panel lists what is left, and a class can be cleared and everything refilled', async ({ page }) => {
  const { owner, secA, version } = await seed();
  await signInAs(page, owner.email);
  await page.goto(`/academic-setup/timetable?version=${version.id}&section=${secA.id}`);

  // Nothing placed yet: both classes are short, and this class's tally says so.
  await expect(page.getByTestId('check-group-missing')).toContainText('Class 1 A');
  await expect(page.getByTestId('check-group-missing')).toContainText('0 of 3 periods');
  await expect(page.getByTestId('class-tally')).toContainText('/3');

  await page.getByTestId('fill-all-classes').click();
  await expect(page.getByText('Placed 6 periods across 2 classes.')).toBeVisible();
  // Everything is placed; only the missing teachers are left to look at.
  await expect(page.getByTestId('check-group-missing')).toHaveCount(0);
  await expect(page.getByTestId('check-group-teacher')).toContainText('Class 1 A: 3 lessons have no teacher');

  await page.getByTestId('clear-class').click();
  await page.getByTestId('confirm-clear').click();
  await expect(page.getByText('Cleared 3 periods from this class.')).toBeVisible();
  await expect(page.locator('[data-testid^="grid-slot-"]')).toHaveCount(0);

  await page.getByTestId('clear-and-refill').click();
  await page.getByTestId('confirm-clear').click();
  await expect(page.getByText('Placed 6 periods across 2 classes.')).toBeVisible();
  await expect(page.locator('[data-testid^="grid-slot-"]')).toHaveCount(3);
});

test('a lesson is moved by clicking where it should go, and a draft can be deleted', async ({ page }) => {
  const { owner, secA, version } = await seed();
  await signInAs(page, owner.email);
  await page.goto(`/academic-setup/timetable?version=${version.id}&section=${secA.id}`);
  await page.getByRole('button', { name: 'Fill this class only' }).click();
  await expect(page.getByText('Placed 3 periods.')).toBeVisible();

  await page.getByTestId('move-slot-1-1').click();
  await expect(page.getByTestId('move-banner')).toContainText('Monday period 1');
  await page.getByTestId('grid-cell-1-3').click();
  await expect(page.getByText('Lesson moved.')).toBeVisible();
  await expect(page.getByTestId('grid-cell-1-3')).toContainText('Chemistry');
  await expect(page.getByTestId('grid-cell-1-1')).toContainText('Free');

  await page.getByTestId('delete-draft').click();
  await page.getByTestId('confirm-delete-draft').click();
  await expect(page.getByText('Draft deleted.')).toBeVisible();
  await expect(page.getByTestId('start-timetable')).toBeVisible();
});
