import { test, expect } from '@playwright/test';
import { seedFeesTenant } from './support/fees-seed';
import { signInAs } from './support/hr-seed';

test('an owner sets the campus exam board, adds a stream and puts a section on it', async ({ page }) => {
  test.setTimeout(120000);
  const seed = await seedFeesTenant(0, 'streams-e2e');
  const { error: subjectError } = await seed.db.from('subject').insert({ tenant_id: seed.tenant, code: 'PHY', name_en: 'Physics' });
  if (subjectError) throw subjectError;
  await signInAs(page, seed.email);

  const { data: campus } = await seed.db.from('campus').select('id').eq('tenant_id', seed.tenant).single();
  const { data: session } = await seed.db.from('academic_session').select('id').eq('tenant_id', seed.tenant).eq('is_current', true).limit(1).single();
  const { data: class9 } = await seed.db.from('class_level').select('id').eq('tenant_id', seed.tenant).eq('code', '9').single();
  const { error: sectionError } = await seed.db.from('class_section').insert({ tenant_id: seed.tenant, campus_id: campus!.id, session_id: session!.id, class_level_id: class9!.id, name: 'B', capacity: 40 });
  if (sectionError) throw sectionError;

  await page.goto('/academic-setup/streams');
  // Province first, then only that province's boards.
  const picker = page.locator('[data-testid^="board-picker-"]').first();
  await expect(picker.getByLabel('Board')).toBeDisabled();
  await picker.getByLabel('Province').selectOption('Punjab');
  await expect(picker.getByLabel('Board').locator('option')).toHaveCount(10);
  await picker.getByLabel('Board').selectOption({ label: 'BISE Rawalpindi' });
  await picker.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Board saved: BISE Rawalpindi.')).toBeVisible();
  await expect(page.getByTestId('campus-boards')).toContainText('BISE Rawalpindi');
  await expect.poll(async () => (await seed.db.from('campus_setting').select('value').eq('campus_id', campus!.id).eq('key', 'board').single()).data?.value).toBe('PUNJAB');

  // One click adds Science and Arts from Class 9, then the Class 9 section is put in Science.
  await page.getByTestId('add-matric-groups').click();
  await expect(page.getByText('Added 2 groups.')).toBeVisible();
  await expect(page.getByTestId('stream-SCI')).toContainText('Science');
  await page.getByTestId('section-groups').getByRole('combobox').first().selectOption({ label: 'Science' });
  await expect(page.getByText(/group saved/)).toBeVisible();
  await expect.poll(async () => (await seed.db.from('class_section').select('stream_id').eq('tenant_id', seed.tenant).eq('name', 'B').single()).data?.stream_id).toBeTruthy();

  await page.getByTestId('stream-toggle-SCI').click();
  await expect(page.getByTestId('stream-SCI')).toContainText('Inactive');

  // Deleting a group asks in the app's own dialog, not the browser's.
  await page.getByTestId('stream-ARTS').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('dialog')).toContainText('Delete the Arts group?');
  await page.getByTestId('confirm-action').click();
  await expect(page.getByTestId('stream-ARTS')).toHaveCount(0);

  // A group of the school's own.
  await page.getByText('Add a different group').click();
  const form = page.getByTestId('stream-form');
  await form.getByLabel('Name', { exact: true }).fill('Computer Science');
  await form.getByLabel('Short code').fill('CS');
  await form.getByLabel('Starts from class').selectOption({ index: 1 });
  await page.getByTestId('stream-form-submit').click();
  await expect(page.getByTestId('stream-CS')).toContainText('Computer Science');

  // Marks and homework are one short list with one Save.
  const rules = page.getByTestId('rules-form');
  await rules.getByLabel('How marks are typed').selectOption('1');
  await rules.getByLabel('Most homework a section gets in a day').fill('3');
  await page.getByTestId('rules-save').click();
  await expect(page.getByText('Rules saved.')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('rules-form').getByLabel('How marks are typed')).toHaveValue('1');
  await expect(page.getByTestId('rules-form').getByLabel('Most homework a section gets in a day')).toHaveValue('3');

  await page.getByText('Advanced: subject codes').click();
  const code = page.getByTestId('board-code-form');
  await code.getByLabel('Subject').selectOption({ label: 'Physics' });
  await code.getByLabel('Board', { exact: true }).selectOption('PUNJAB');
  await code.getByLabel('Code used by the board').fill('PHY-12');
  await page.getByTestId('board-code-form-submit').click();
  await expect(page.getByTestId('board-codes')).toContainText('Physics · Punjab boards (Lahore, Rawalpindi, Multan and the rest): PHY-12');

  // Class 1 holds no students in this seed, so it can be hidden and offered again.
  const class1 = page.getByTestId('class-offered-Class 1');
  await class1.getByRole('button', { name: 'Hide' }).click();
  await expect(class1.getByRole('button', { name: 'Offer again' })).toBeVisible();
  await class1.getByRole('button', { name: 'Offer again' }).click();
  await expect(class1.getByRole('button', { name: 'Hide' })).toBeVisible();
});

test('a roll number is changed by hand, then the section is renumbered A to Z', async ({ page }) => {
  test.setTimeout(120000);
  const seed = await seedFeesTenant(3, 'rolls-e2e');
  const { data: section } = await seed.db.from('class_section').select('id').eq('tenant_id', seed.tenant).single();
  await signInAs(page, seed.email);

  await page.goto(`/academic-setup/class-reports/class-list?section=${section!.id}`);
  const kid3 = page.getByLabel('Roll number of rolls-e2e Kid 3');
  await kid3.fill('2');
  await kid3.blur();
  await expect(page.getByText('Roll 2 is already taken in this section.')).toBeVisible();
  await kid3.fill('9');
  await kid3.blur();
  await expect(page.getByText('Roll number saved.')).toBeVisible();
  // Let the saved roll's page refresh land before the next action, so a late refresh cannot overwrite the renumbering.
  await page.waitForLoadState('networkidle');
  await expect(page.getByLabel('Roll number of rolls-e2e Kid 3')).toHaveValue('9');

  await page.getByTestId('renumber-rolls').click();
  await page.getByTestId('confirm-action').click();
  await expect(page.getByText('Renumbered 3 students A to Z.')).toBeVisible();
  await expect(page.getByLabel('Roll number of rolls-e2e Kid 3')).toHaveValue('3');
  await expect(page.getByLabel('Roll number of rolls-e2e Kid 1')).toHaveValue('1');
});
