import { test, expect, type Page } from '@playwright/test';
import { pageReady, showFullMenu } from './support/ready';
import { randomUUID } from 'node:crypto';
import { seedSchoolOwner, seedSection, SCHOOL_OWNER_PASSWORD, type SeededSchoolOwner } from './support/school-owner-seed';

// Audit step 2.19.
//   UX-02  the menu remembers the sections you opened, the pages you pinned and the pages you
//          opened last, and a teacher is not shown screens that only refuse them;
//   UX-04  one approvals inbox with a count in the header, and dashboards that lead to the work.

async function signIn(page: Page, email: string, password: string, fullMenu = true) {
  await page.goto('/login');
  await pageReady(page);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  if (fullMenu) {
    await pageReady(page);
    await showFullMenu(page);
  }
}

async function seedUser(owner: SeededSchoolOwner, role: string): Promise<{ email: string; password: string; userId: string }> {
  const email = `${role.replace(/_/g, '-')}-${randomUUID().slice(0, 8)}@nav-219-e2e.test`;
  const { data: created, error: e1 } = await owner.admin.auth.admin.createUser({ email, password: SCHOOL_OWNER_PASSWORD, email_confirm: true });
  if (e1 || !created.user) throw e1 ?? new Error(`${role} creation failed`);
  const { error: e2 } = await owner.admin.from('app_user').insert({ user_id: created.user.id, tenant_id: owner.tenantId, app_role: role, full_name: `E2E ${role}` });
  if (e2) throw e2;
  const { error: e3 } = await owner.admin.from('user_campus').insert({ user_id: created.user.id, tenant_id: owner.tenantId, campus_id: owner.campusId });
  if (e3) throw e3;
  return { email, password: SCHOOL_OWNER_PASSWORD, userId: created.user.id };
}

/** One section with one student, and `count` leave requests from a parent waiting for a decision. */
async function seedLeaveRequests(owner: SeededSchoolOwner, count: number): Promise<{ sectionId: string }> {
  const sectionId = await seedSection(owner, '1', 'A');
  const { data: section, error: e0 } = await owner.admin.from('class_section').select('session_id, class_level_id').eq('id', sectionId).single();
  if (e0 || !section) throw e0 ?? new Error('section not found');
  const base = { tenant_id: owner.tenantId, campus_id: owner.campusId, session_id: section.session_id };
  const { data: student, error: e1 } = await owner.admin
    .from('student')
    .insert({ tenant_id: owner.tenantId, campus_id: owner.campusId, gr_number: `NV-${randomUUID().slice(0, 6)}`, name_en: 'Sara Ahmed', dob: '2018-01-01', gender: 'female', status: 'active' })
    .select('id')
    .single();
  if (e1 || !student) throw e1 ?? new Error('student creation failed');
  const { data: enrolment, error: e2 } = await owner.admin
    .from('enrolment')
    .insert({ ...base, class_level_id: section.class_level_id, section_id: sectionId, student_id: student.id })
    .select('id')
    .single();
  if (e2 || !enrolment) throw e2 ?? new Error('enrolment creation failed');
  const { data: ownerUser } = await owner.admin.from('app_user').select('user_id').eq('tenant_id', owner.tenantId).eq('app_role', 'owner').single();
  for (let i = 0; i < count; i += 1) {
    const day = `2027-02-${String(10 + i * 3).padStart(2, '0')}`;
    const { error } = await owner.admin.from('student_leave_application').insert({
      ...base,
      enrolment_id: enrolment.id,
      applied_by_user_id: ownerUser!.user_id,
      applied_via: 'parent',
      from_date: day,
      to_date: day,
      reason_category: 'medical',
      remarks: 'Fever',
    });
    if (error) throw error;
  }
  return { sectionId };
}

const mainNav = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const sectionButton = (page: Page, name: string) => mainNav(page).getByRole('button', { name, exact: true });

test('the menu keeps the sections you opened, your pinned pages and the pages you opened last', async ({ page }) => {
  const owner = await seedSchoolOwner('nav-219-memory');
  await signIn(page, owner.email, owner.password);

  // A section opened by hand stays open when you go somewhere else (it used to snap shut).
  await sectionButton(page, 'Attendance').click();
  await expect(sectionButton(page, 'Attendance')).toHaveAttribute('aria-expanded', 'true');
  await sectionButton(page, 'Students').click();
  await mainNav(page).getByRole('link', { name: 'All Students', exact: true }).click();
  await expect(page).toHaveURL(/\/students$/);
  await expect(sectionButton(page, 'Attendance')).toHaveAttribute('aria-expanded', 'true');

  // Nothing is pinned yet, so there is no Pinned list. Pin the register from the open section.
  await expect(page.getByTestId('nav-pinned')).toHaveCount(0);
  await mainNav(page).getByTestId('nav-pin-/attendance/register').click();
  const pinned = page.getByTestId('nav-pinned');
  await expect(pinned.getByRole('link', { name: 'Daily Register' })).toBeVisible();
  await expect(mainNav(page).getByTestId('nav-pin-/attendance/register').first()).toHaveAttribute('aria-pressed', 'true');

  // The pin leads there, and after a full reload the menu is as it was left.
  await pinned.getByRole('link', { name: 'Daily Register' }).click();
  await expect(page).toHaveURL(/\/attendance\/register/);
  await mainNav(page).getByRole('link', { name: 'Corrections', exact: true }).click();
  await expect(page).toHaveURL(/\/attendance\/corrections$/);
  await page.reload();
  await expect(page.getByTestId('nav-pinned').getByRole('link', { name: 'Daily Register' })).toBeVisible();
  await expect(sectionButton(page, 'Students')).toHaveAttribute('aria-expanded', 'true');

  // Recent lists the pages opened before this one, newest first, without the pinned one.
  const recent = page.getByTestId('nav-recent');
  await recent.getByRole('button', { name: 'Recent', exact: true }).click();
  await expect(recent.getByRole('link')).toHaveText(['All Students']);

  // Unpinning takes the list away again; the page is back under Recent.
  await page.getByTestId('nav-pinned').getByTestId('nav-pin-/attendance/register').click();
  await expect(page.getByTestId('nav-pinned')).toHaveCount(0);
  await expect(recent.getByRole('link')).toHaveText(['Daily Register', 'All Students']);

  // Closing a section by hand is remembered too.
  await sectionButton(page, 'Students').click();
  await expect(sectionButton(page, 'Students')).toHaveAttribute('aria-expanded', 'false');
  await page.reload();
  await expect(sectionButton(page, 'Students')).toHaveAttribute('aria-expanded', 'false');
  await expect(sectionButton(page, 'Attendance')).toHaveAttribute('aria-expanded', 'true');
});

test('the menu starts short: a dozen entries, each opening a page of jobs, with the full menu one click away', async ({ page }) => {
  const owner = await seedSchoolOwner('nav-short-menu');
  await signIn(page, owner.email, owner.password, false);
  await pageReady(page);

  // The home page leads with jobs, not figures.
  await expect(page.getByTestId('dashboard-tasks').getByRole('link', { name: 'Mark attendance' })).toBeVisible();

  const short = page.getByTestId('nav-short').first();
  await expect(short.getByRole('link')).toHaveText([
    'Setup', 'Home', 'Students', 'Attendance', 'Classes & Timetable', 'Exams & Results', 'Fees', 'Accounts & Salaries', 'Staff', 'Messages',
    'Transport, Hostel & Library', 'Reports', 'Settings',
  ]);

  // Fees opens a page of everyday jobs, with every fees page under them.
  await short.getByRole('link', { name: 'Fees', exact: true }).click();
  await expect(page).toHaveURL(/\/menu\/fees$/);
  await expect(page.getByRole('heading', { name: 'Fees', level: 1 })).toBeVisible();
  await expect(page.getByTestId('menu-section-fees').getByRole('link', { name: 'Fee Structure' })).toBeVisible();
  await page.getByTestId('menu-help').locator('summary').click();
  await expect(page.getByTestId('menu-help')).toContainText('make the challans for every class');
  await page.getByTestId('menu-tasks').getByRole('link', { name: 'Take a fee payment' }).click();
  await expect(page).toHaveURL(/\/fees\/counter$/);
  await expect(short.getByRole('link', { name: 'Fees', exact: true })).toHaveAttribute('aria-current', 'page');

  // The full menu is one click away, and the choice is remembered.
  await page.getByTestId('nav-mode').first().click();
  await expect(sectionButton(page, 'Payroll')).toBeVisible();
  await page.reload();
  await pageReady(page);
  await expect(sectionButton(page, 'Payroll')).toBeVisible();
  await page.getByTestId('nav-mode').first().click();
  await expect(page.getByTestId('nav-short').first()).toBeVisible();
});

test('a class teacher is not shown the screens that would only refuse them', async ({ page }) => {
  const owner = await seedSchoolOwner('nav-219-teacher');
  const teacher = await seedUser(owner, 'class_teacher');
  await signIn(page, teacher.email, teacher.password);

  await sectionButton(page, 'Examinations').click();
  await expect(mainNav(page).getByRole('link', { name: 'Mark Entry', exact: true })).toBeVisible();
  await expect(mainNav(page).getByRole('link', { name: 'Mark Review', exact: true })).toHaveCount(0);
  await expect(mainNav(page).getByRole('link', { name: 'Exam Terms', exact: true })).toHaveCount(0);

  await sectionButton(page, 'Academics').click();
  await expect(mainNav(page).getByRole('link', { name: 'Rooms', exact: true })).toHaveCount(0);
  // With the two set-up tabs gone, Timetable opens on the timetable itself.
  await expect(mainNav(page).getByRole('link', { name: 'Timetable', exact: true })).toHaveAttribute('href', '/academic-setup/timetable');

  // The pages still exist for them by address; only the links went.
  await page.goto('/exams/approvals');
  await expect(page.getByTestId('mark-approvals-forbidden')).toBeVisible();
});

test('requests waiting for a decision are counted in the header and listed in one inbox', async ({ page }) => {
  const owner = await seedSchoolOwner('nav-219-inbox');
  const principal = await seedUser(owner, 'principal');
  const subjectTeacher = await seedUser(owner, 'subject_teacher');
  await seedLeaveRequests(owner, 2);

  await signIn(page, principal.email, principal.password);

  // The header says how many, on every page, and the dashboard has a tile that leads to them.
  await expect(page.getByTestId('approvals-waiting')).toHaveText('2');
  await expect(page.getByRole('link', { name: /Waiting for your decision/ })).toContainText('2');
  await page.getByTestId('approvals-link').click();
  await expect(page).toHaveURL(/\/approvals$/);
  await expect(page.getByRole('heading', { name: 'Approvals inbox' })).toBeVisible();

  await expect(page.getByTestId('inbox-total')).toHaveText('2');
  await expect(page.getByTestId('inbox-count-student_leave')).toHaveText('2');
  await expect(page.getByTestId('inbox-queue-student_leave')).toContainText('oldest waiting since today');
  // Queues that are theirs but empty are named, so they know what else will turn up here.
  await expect(page.getByTestId('inbox-quiet')).toContainText('Staff leave');
  await expect(page.getByTestId('inbox-quiet')).toContainText('Attendance corrections');

  // The row opens the screen where the decision is taken. Deciding one takes it off the count.
  await page.getByTestId('inbox-queue-student_leave').click();
  await expect(page).toHaveURL(/\/attendance\/student-leaves/);
  const row = page.getByTestId('leave-row').filter({ hasText: 'Sara Ahmed' }).first();
  await row.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('Leave approved.')).toBeVisible();
  await page.goto('/approvals');
  await expect(page.getByTestId('inbox-count-student_leave')).toHaveText('1');
  await expect(page.getByTestId('approvals-waiting')).toHaveText('1');

  // Someone to whom nothing is routed has no inbox link, and the page says so plainly.
  await page.context().clearCookies();
  await signIn(page, subjectTeacher.email, subjectTeacher.password);
  await expect(page.getByTestId('approvals-link')).toHaveCount(0);
  await page.goto('/approvals');
  await expect(page.getByTestId('inbox-not-an-approver')).toBeVisible();
});

test('dashboard figures and the Today lists lead to the work', async ({ page }) => {
  const owner = await seedSchoolOwner('nav-219-dashboard');
  // The campus works every day, so today is a school day with a register to take, whatever day the test runs.
  await owner.admin.from('campus').update({ working_days: [1, 2, 3, 4, 5, 6, 7] }).eq('id', owner.campusId);
  const { sectionId } = await seedLeaveRequests(owner, 0);
  const today = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - 2 * 86400_000).toISOString().slice(0, 10);
  const { error: refreshError } = await owner.admin.rpc('refresh_agg_campus_day', { p_from: from, p_to: today, p_tenant_id: owner.tenantId });
  expect(refreshError).toBeNull();

  await signIn(page, owner.email, owner.password);

  // A figure is a link to the screen behind it.
  await page.getByRole('link', { name: /Active students/ }).click();
  await expect(page).toHaveURL(/\/students$/);
  await page.goto('/dashboard');
  await page.getByRole('link', { name: /Attendance today/ }).click();
  await expect(page).toHaveURL(/\/dashboard\/today$/);

  // A section that has not marked attendance opens its register, with the section already chosen.
  const unmarked = page.getByTestId('unmarked-section-link').first();
  await expect(unmarked).toHaveAttribute('href', `/attendance/register?section=${sectionId}`);
  await unmarked.click();
  await expect(page).toHaveURL(new RegExp(`/attendance/register\\?section=${sectionId}`));
  await expect(page.getByText('Sara Ahmed')).toBeVisible();
});

test('on a day the campus is closed, Today says so and lists no section to chase', async ({ page }) => {
  const owner = await seedSchoolOwner('nav-today-closed');
  await seedSection(owner);
  // Pakistan's date and weekday, whatever the time zone of the machine running the test.
  const karachi = new Date(Date.now() + 5 * 3600_000);
  const today = karachi.toISOString().slice(0, 10);
  const weekday = karachi.getUTCDay() || 7;

  // Today is the campus's weekly day off.
  const { error: offError } = await owner.admin
    .from('campus')
    .update({ working_days: [1, 2, 3, 4, 5, 6, 7].filter((d) => d !== weekday) })
    .eq('id', owner.campusId);
  expect(offError).toBeNull();
  await signIn(page, owner.email, owner.password);
  await page.goto('/dashboard/today');
  await expect(page.getByTestId('campus-closed')).toContainText('Today is not a school day at this campus');
  await expect(page.getByTestId('unmarked-section')).toHaveCount(0);

  // A holiday on a school day is named.
  await owner.admin.from('campus').update({ working_days: [1, 2, 3, 4, 5, 6, 7] }).eq('id', owner.campusId);
  const { error: holidayError } = await owner.admin
    .from('holiday_calendar')
    .insert({ tenant_id: owner.tenantId, campus_id: owner.campusId, holiday_date: today, name: 'Founders Day' });
  expect(holidayError).toBeNull();
  await page.reload();
  await expect(page.getByTestId('campus-closed')).toContainText('Today is a holiday at this campus (Founders Day)');
  await expect(page.getByTestId('unmarked-section')).toHaveCount(0);

  // An open day lists the section waiting for its register again.
  await owner.admin.from('holiday_calendar').delete().eq('tenant_id', owner.tenantId);
  await page.reload();
  await expect(page.getByTestId('campus-closed')).toHaveCount(0);
  await expect(page.getByTestId('unmarked-section')).toHaveCount(1);
});
