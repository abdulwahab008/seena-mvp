import { test, expect, type Page } from '@playwright/test';
import { pageReady } from './support/ready';
import { randomUUID } from 'node:crypto';
import { seedSchoolOwner, seedSection, type SeededSchoolOwner } from './support/school-owner-seed';

// Audit step 2.21.
//   UX-07  a filter applies as it is changed, a list sorts by its headings with the order in the
//          address, and one pager says how much of the list is on the page;
//   UX-08  a dialog asks before a slip throws away what was typed, a long dropdown of people
//          has a type-to-find box, and a date field reads as a date;
//   UX-09  the same amount is written the same way everywhere.

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/login');
  await pageReady(page);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

async function seedStudents(owner: SeededSchoolOwner, students: { name: string; father: string; gr: string; gender: 'male' | 'female' }[]) {
  const sectionId = await seedSection(owner, '1', 'A');
  const { data: section, error: e0 } = await owner.admin.from('class_section').select('session_id, class_level_id').eq('id', sectionId).single();
  if (e0 || !section) throw e0 ?? new Error('section not found');
  for (const s of students) {
    const { data: student, error: e1 } = await owner.admin
      .from('student')
      .insert({ tenant_id: owner.tenantId, campus_id: owner.campusId, gr_number: s.gr, name_en: s.name, father_name_en: s.father, dob: '2018-01-01', gender: s.gender, status: 'active' })
      .select('id')
      .single();
    if (e1 || !student) throw e1 ?? new Error('student creation failed');
    const { error: e2 } = await owner.admin
      .from('enrolment')
      .insert({ tenant_id: owner.tenantId, campus_id: owner.campusId, session_id: section.session_id, class_level_id: section.class_level_id, section_id: sectionId, student_id: student.id });
    if (e2) throw e2;
  }
}

const rows = (page: Page) => page.locator('[data-testid^="student-row-"]');

test('the student list follows its filters as they change, sorts by its headings and says how much it shows', async ({ page }) => {
  const owner = await seedSchoolOwner('lists-221');
  const run = randomUUID().slice(0, 5).toUpperCase();
  await seedStudents(owner, [
    { name: 'Zara Ali', father: 'Imran Ali', gr: `${run}-1`, gender: 'female' },
    { name: 'Ahmed Raza', father: 'Waqar Raza', gr: `${run}-2`, gender: 'male' },
    { name: 'Maryam Bibi', father: 'Aslam Khan', gr: `${run}-3`, gender: 'female' },
  ]);
  await signIn(page, owner.email, owner.password);
  await page.goto('/students');
  // The admission form on the same page has fields of the same names.
  const filters = page.getByTestId('student-filters');

  // GR order to begin with, and the line under the list counts what is shown.
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).first()).toContainText('Zara Ali');
  await expect(page.getByTestId('pager-range')).toHaveText('Showing 1–3 of 3 students');

  // Choosing a filter is enough: no press on Search.
  await filters.getByLabel('Gender').selectOption('male');
  await expect(page).toHaveURL(/gender=male/);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Ahmed Raza');
  await expect(page.getByTestId('pager-range')).toHaveText('Showing 1–1 of 1 student');

  // Typed text waits for Enter, so a half-typed name fetches nothing…
  await filters.getByLabel('Gender').selectOption('');
  await expect(rows(page)).toHaveCount(3);
  await filters.getByLabel('Search text').fill('Maryam');
  await filters.getByLabel('Search by').selectOption('father');
  await expect(rows(page)).toHaveCount(3);
  // …and what was typed is still there after another filter refreshed the list.
  await filters.getByLabel('Status').selectOption('all');
  await expect(page).toHaveURL(/status=all/);
  await expect(filters.getByLabel('Search text')).toHaveValue('Maryam');
  await filters.getByLabel('Search by').selectOption('name');
  await filters.getByLabel('Search text').press('Enter');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Maryam Bibi');

  // A heading sorts: once for A to Z, again for Z to A. The order is in the address.
  await filters.getByRole('link', { name: 'Clear', exact: true }).click();
  await expect(rows(page)).toHaveCount(3);
  await page.getByTestId('sort-name').click();
  await expect(page).toHaveURL(/sort=name/);
  await expect(rows(page).first()).toContainText('Ahmed Raza');
  await expect(page.getByRole('columnheader', { name: 'Name', exact: true })).toHaveAttribute('aria-sort', 'ascending');
  await page.getByTestId('sort-name').click();
  await expect(page).toHaveURL(/sort=-name/);
  await expect(rows(page).first()).toContainText('Zara Ali');
  await expect(page.getByRole('columnheader', { name: 'Name', exact: true })).toHaveAttribute('aria-sort', 'descending');
  await page.getByTestId('sort-father').click();
  await expect(rows(page).first()).toContainText('Maryam Bibi');

  // The order survives a filter change and a reload, and a made-up column is ignored.
  await filters.getByLabel('Gender').selectOption('female');
  await expect(page).toHaveURL(/sort=father/);
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).first()).toContainText('Maryam Bibi');
  await page.reload();
  await expect(rows(page).first()).toContainText('Maryam Bibi');
  await page.goto('/students?sort=-cnic');
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).first()).toContainText('Zara Ali');
});

test('a dialog asks before a slip throws away what was typed', async ({ page }) => {
  const owner = await seedSchoolOwner('forms-221');
  await signIn(page, owner.email, owner.password);
  await page.goto('/staff');

  // Escape with the calendar open puts the calendar away, not the dialog around it.
  await page.getByTestId('open-add-staff-modal').click();
  await expect(page.getByTestId('staff-full-name')).toBeVisible();
  await page.getByTestId('staff-dob').click();
  await expect(page.getByTestId('staff-dob-popover')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('staff-dob-popover')).toHaveCount(0);
  await expect(page.getByTestId('staff-full-name')).toBeVisible();

  // Nothing typed: Escape closes the dialog straight away.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('staff-full-name')).toBeHidden();

  // Something typed: Escape asks first, and "Keep editing" keeps every word.
  await page.getByTestId('open-add-staff-modal').click();
  await page.getByTestId('staff-full-name').fill('Nadia Hussain');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('modal-unsaved')).toContainText('Close without saving?');
  await expect(page.getByTestId('staff-full-name')).toBeVisible();
  await page.getByTestId('modal-keep-editing').click();
  await expect(page.getByTestId('modal-unsaved')).toHaveCount(0);
  await expect(page.getByTestId('staff-full-name')).toHaveValue('Nadia Hussain');

  // A click outside the dialog asks too; only "Discard changes" closes it.
  await page.mouse.click(4, 4);
  await expect(page.getByTestId('modal-unsaved')).toBeVisible();
  await expect(page.getByTestId('staff-full-name')).toHaveValue('Nadia Hussain');
  await page.getByTestId('modal-discard').click();
  await expect(page.getByTestId('staff-full-name')).toBeHidden();
});

test('the Add staff dialog shows every problem under its field, and keeps the optional details folded', async ({ page }) => {
  const owner = await seedSchoolOwner('fields-337');
  await signIn(page, owner.email, owner.password);
  await page.goto('/staff');
  await page.getByTestId('open-add-staff-modal').click();

  // The optional details start folded away.
  await expect(page.getByTestId('staff-address')).toBeHidden();
  await expect(page.getByTestId('staff-more-details')).not.toHaveAttribute('open', '');

  // Sending it empty: a message under each field that needs one, all at once, and the cursor on
  // the first. The date of joining starts on today, so it has none.
  await page.getByTestId('submit-staff-registration').click();
  await expect(page.getByTestId('staff-full-name-error')).toHaveText('Enter their full name.');
  await expect(page.getByTestId('staff-cnic-error')).toContainText('13-digit CNIC');
  await expect(page.getByTestId('staff-dob-error')).toHaveText('Enter their date of birth.');
  await expect(page.getByTestId('staff-mobile-error')).toContainText('mobile number');
  await expect(page.getByTestId('staff-doj-error')).toHaveCount(0);
  await expect(page.getByTestId('staff-full-name')).toBeFocused();
  await expect(page.getByTestId('staff-full-name')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByTestId('staff-full-name')).toHaveAccessibleDescription('Enter their full name.');
  await expect(page.getByTestId('staff-created-success-card')).toHaveCount(0);

  // Fixing a field takes its message away; the others stay until they are fixed.
  await page.getByTestId('staff-full-name').fill('Nadia Hussain');
  await expect(page.getByTestId('staff-full-name-error')).toHaveCount(0);
  await expect(page.getByTestId('staff-cnic-error')).toBeVisible();
  await page.getByTestId('submit-staff-registration').click();
  await expect(page.getByTestId('staff-cnic')).toBeFocused();
});

test('a long dropdown of staff has a type-to-find box, and a date filter reads as a date and applies itself', async ({ page }) => {
  const owner = await seedSchoolOwner('finder-221');
  const run = randomUUID().slice(0, 5);
  const staff = Array.from({ length: 14 }, (_, i) => ({
    tenant_id: owner.tenantId,
    campus_id: owner.campusId,
    employee_code: `F${run}${String(i + 1).padStart(2, '0')}`,
    cnic: `35202-${String(1000000 + i).slice(0, 7)}-${i % 10}`,
    gender: 'female' as const,
    full_name: i === 9 ? 'Rukhsana Parveen' : `Teacher ${String(i + 1).padStart(2, '0')}`,
    doj: '2020-01-01',
  }));
  const { data: created, error } = await owner.admin.from('staff').insert(staff).select('id, full_name');
  if (error) throw new Error(error.message);
  const rukhsana = created!.find((s) => s.full_name === 'Rukhsana Parveen')!;
  await signIn(page, owner.email, owner.password);

  // Fourteen names is past the point where scrolling is quicker than typing.
  await page.goto('/assets/custody');
  const picker = page.getByTestId('clearance-checker');
  const find = picker.getByLabel('Quick find in the list above');
  await expect(find).toBeVisible();
  await find.fill('parv');
  await expect(picker.getByTestId('select-finder-match')).toHaveCount(1);
  await picker.getByTestId('select-finder-match').click();
  await expect(picker.locator('#clearance-staff')).toHaveValue(rukhsana.id);
  await expect(find).toHaveValue('');
  // The button that needed a choice is now live: the screen saw the pick, not just the box.
  await expect(picker.getByTestId('clearance-check')).toBeEnabled();
  // Enter takes the first match, and does not send a form.
  await find.fill('teacher 03');
  await find.press('Enter');
  await expect(picker.locator('#clearance-staff')).not.toHaveValue(rukhsana.id);
  await expect(picker.locator('#clearance-staff')).not.toHaveValue('');

  // A date filter: the box holds 2026-12-01 for the form, and reads "01 Dec 2026" on screen.
  await page.goto('/attendance/daily-report');
  const date = page.getByLabel('Date', { exact: true });
  await date.fill('2026-12-01');
  await date.press('Tab');
  // Leaving the field applied it: no press on Show.
  await expect(page).toHaveURL(/date=2026-12-01/);
  await expect(page.locator('[data-readable="01 Dec 2026"]')).toHaveCount(1);
  await expect(page.getByLabel('Date', { exact: true })).toHaveValue('2026-12-01');
  // Typed the way people here write a date, it is understood.
  await page.getByLabel('Date', { exact: true }).fill('02/12/2026');
  await expect(page.getByLabel('Date', { exact: true })).toHaveValue('2026-12-02');
});
