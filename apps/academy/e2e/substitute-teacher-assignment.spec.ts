import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { pkNow } from './support/pk-time';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

// The substitution date is computed from today, never a literal: this spec
// has to keep meaning the same thing next week and next year. Its actual
// weekday is still derived (never hand-picked) so the seeded
// timetable_slot rows, the staff_attendance/leave_application rows and the
// date typed into the UI always agree on which weekday they represent —
// create_substitution() and suggest_substitutes() both reject a
// SUB_DATE_WEEKDAY_MISMATCH outright.
//
// Anchored to the Monday of the current week: suggest_substitutes() and
// create_substitution() resolve the period's clock time through
// resolve_bell_template_for_weekday(), so the weekday is load-bearing for
// the busy-vs-free ranking this spec asserts. Monday keeps it clear of
// FR-F02's Friday shortened schedule (a different template, so different
// times, so a different overlap answer) and of Sunday, which is not a
// school day at all.
function mondayOfCurrentWeek(): string {
  const now = pkNow();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

const SUB_DATE = mondayOfCurrentWeek();
const WEEKDAY = new Date(`${SUB_DATE}T00:00:00Z`).getUTCDay();

async function seedTenant() {
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const runId = randomUUID().slice(0, 8);
  const password = 'e2e-test-password-123!';
  const ownerEmail = `owner-${runId}@sub-e2e.test`;
  const absentEmail = `absent-${runId}@sub-e2e.test`;
  const busyEmail = `busy-${runId}@sub-e2e.test`;
  const freeEmail = `free-${runId}@sub-e2e.test`;
  const absentName = 'Ayesha Malik';
  const busyName = 'Bilal Khan';
  const freeName = 'Faiza Sheikh';

  const { data: tenantId, error: e1 } = await admin.rpc('provision_tenant', {
    p_slug: `sub-e2e-${runId}`,
    p_legal_name: `Sub E2E School ${runId}`,
    p_owner_email: ownerEmail,
  });
  if (e1) throw e1;
  const { data: campus } = await admin.from('campus').select('id').eq('tenant_id', tenantId as string).single();
  const { data: session } = await admin.from('academic_session').select('id').eq('tenant_id', tenantId as string).single();
  const { data: classLevel } = await admin.from('class_level').select('id').eq('tenant_id', tenantId as string).eq('code', '1').single();

  const { data: ownerUser, error: e2 } = await admin.auth.admin.createUser({ email: ownerEmail, password, email_confirm: true });
  if (e2 || !ownerUser.user) throw e2 ?? new Error('owner creation failed');
  const { error: e3 } = await admin
    .from('app_user')
    .insert({ user_id: ownerUser.user.id, tenant_id: tenantId as string, app_role: 'owner', full_name: 'E2E Owner' });
  if (e3) throw e3;

  const { data: absentUser, error: e4 } = await admin.auth.admin.createUser({ email: absentEmail, password, email_confirm: true });
  if (e4 || !absentUser.user) throw e4 ?? new Error('absent teacher creation failed');
  const { error: e5 } = await admin
    .from('app_user')
    .insert({ user_id: absentUser.user.id, tenant_id: tenantId as string, app_role: 'subject_teacher', full_name: absentName });
  if (e5) throw e5;
  // FR-A12's campus gate: the absent teacher is the only seeded teacher who
  // signs in, and a campus-scoped role with zero active user_campus rows is
  // shown the "No campus assigned" screen instead of any /(app) page. The
  // busy/free teachers never sign in and suggest_substitutes() ranks by
  // tenant + app_role, so neither needs one.
  const { error: e5b } = await admin
    .from('user_campus')
    .insert({ user_id: absentUser.user.id, tenant_id: tenantId as string, campus_id: campus!.id });
  if (e5b) throw e5b;

  const { data: busyUser, error: e6 } = await admin.auth.admin.createUser({ email: busyEmail, password, email_confirm: true });
  if (e6 || !busyUser.user) throw e6 ?? new Error('busy teacher creation failed');
  const { error: e7 } = await admin
    .from('app_user')
    .insert({ user_id: busyUser.user.id, tenant_id: tenantId as string, app_role: 'subject_teacher', full_name: busyName });
  if (e7) throw e7;

  const { data: freeUser, error: e8 } = await admin.auth.admin.createUser({ email: freeEmail, password, email_confirm: true });
  if (e8 || !freeUser.user) throw e8 ?? new Error('free teacher creation failed');
  const { error: e9 } = await admin
    .from('app_user')
    .insert({ user_id: freeUser.user.id, tenant_id: tenantId as string, app_role: 'subject_teacher', full_name: freeName });
  if (e9) throw e9;

  // AC4 needs a Module D staff record linked back to the absent teacher's
  // login, so cancel_leave_application's trigger can resolve
  // leave_application.staff_id -> app_user.user_id.
  const { data: absentStaff, error: e10 } = await admin
    .from('staff')
    .insert({
      tenant_id: tenantId as string,
      campus_id: campus!.id,
      user_id: absentUser.user.id,
      employee_code: 'T-0001',
      cnic: '42101-1234004-1',
      gender: 'female',
      full_name: absentName,
    })
    .select('id')
    .single();
  if (e10 || !absentStaff) throw e10 ?? new Error('staff creation failed');
  // The busy teacher is marked absent from the substitutions screen at the end.
  const { error: e10b } = await admin.from('staff').insert({
    tenant_id: tenantId as string,
    campus_id: campus!.id,
    user_id: busyUser.user.id,
    employee_code: 'T-0002',
    cnic: '42101-1234005-1',
    gender: 'male',
    full_name: busyName,
  });
  if (e10b) throw e10b;

  const { data: leaveType, error: e11 } = await admin
    .from('leave_type')
    .insert({ tenant_id: tenantId as string, code: 'CASUAL', name_en: 'Casual Leave', entitlement_days: 10 })
    .select('id')
    .single();
  if (e11 || !leaveType) throw e11 ?? new Error('leave type creation failed');

  const { data: sectionA, error: e12 } = await admin
    .from('class_section')
    .insert({ tenant_id: tenantId as string, campus_id: campus!.id, session_id: session!.id, class_level_id: classLevel!.id, name: 'A', capacity: 30 })
    .select('id, name')
    .single();
  if (e12 || !sectionA) throw e12 ?? new Error('section A creation failed');
  const { data: sectionB, error: e13 } = await admin
    .from('class_section')
    .insert({ tenant_id: tenantId as string, campus_id: campus!.id, session_id: session!.id, class_level_id: classLevel!.id, name: 'B', capacity: 30 })
    .select('id')
    .single();
  if (e13 || !sectionB) throw e13 ?? new Error('section B creation failed');

  const { data: physics, error: e14 } = await admin
    .from('subject')
    .insert({ tenant_id: tenantId as string, code: 'PHY', name_en: 'Physics', name_ur: 'فزکس' })
    .select('id')
    .single();
  if (e14 || !physics) throw e14 ?? new Error('subject creation failed');
  const { error: e15 } = await admin
    .from('class_subject')
    .insert({ tenant_id: tenantId as string, campus_id: campus!.id, session_id: session!.id, class_level_id: classLevel!.id, subject_id: physics.id, weekly_periods: 5 });
  if (e15) throw e15;

  const { data: bellTemplate, error: e16 } = await admin
    .from('bell_template')
    .insert({ tenant_id: tenantId as string, campus_id: campus!.id, shift: 'MORNING', code: 'REGULAR', name: 'Regular', is_default: true })
    .select('id')
    .single();
  if (e16 || !bellTemplate) throw e16 ?? new Error('bell template creation failed');
  const { error: e17 } = await admin.from('bell_period').insert([
    { bell_template_id: bellTemplate.id, segment_ordinal: 1, period_no: 1, kind: 'TEACHING', start_time: '08:00', end_time: '08:40' },
    { bell_template_id: bellTemplate.id, segment_ordinal: 2, period_no: 2, kind: 'TEACHING', start_time: '09:00', end_time: '09:40' },
  ]);
  if (e17) throw e17;

  const { data: version, error: e18 } = await admin
    .from('timetable_version')
    // Published and in force on the substitution's date: cover is only for a timetable in use.
    .insert({ tenant_id: tenantId as string, campus_id: campus!.id, session_id: session!.id, shift: 'MORNING', name: 'Live', version_no: 1, status: 'PUBLISHED', effective_from: '2020-01-01' })
    .select('id')
    .single();
  if (e18 || !version) throw e18 ?? new Error('timetable version creation failed');

  // The absent teacher's own period 1 — the row the substitutions screen
  // must list as uncovered, and the row that must stay completely
  // untouched throughout this test.
  const { error: e19 } = await admin.from('timetable_slot').insert({
    tenant_id: tenantId as string,
    campus_id: campus!.id,
    timetable_version_id: version.id,
    section_id: sectionA.id,
    weekday: WEEKDAY,
    period_no: 1,
    subject_id: physics.id,
    staff_id: absentUser.user.id,
  });
  if (e19) throw e19;

  // The busy teacher's own period 1, in a different section but the exact
  // same clock time — AC #2's "already teaches this period" exclusion.
  const { error: e20 } = await admin.from('timetable_slot').insert({
    tenant_id: tenantId as string,
    campus_id: campus!.id,
    timetable_version_id: version.id,
    section_id: sectionB.id,
    weekday: WEEKDAY,
    period_no: 1,
    subject_id: physics.id,
    staff_id: busyUser.user.id,
  });
  if (e20) throw e20;

  // AC1's own trigger: the absent teacher was marked absent for this date.
  const { error: e21 } = await admin
    .from('staff_attendance')
    .insert({ tenant_id: tenantId as string, campus_id: campus!.id, staff_id: absentStaff.id, att_date: SUB_DATE, status: 'absent' });
  if (e21) throw e21;

  // AC4's own precondition: an already-approved application covering the
  // substitution's date, seeded directly with status='approved' (this spec
  // is testing cancel_leave_application, not apply_for_leave/decide).
  const { data: leaveApp, error: e22 } = await admin
    .from('leave_application')
    .insert({
      tenant_id: tenantId as string,
      campus_id: campus!.id,
      staff_id: absentStaff.id,
      leave_type_id: leaveType.id,
      from_date: SUB_DATE,
      to_date: SUB_DATE,
      working_days: 1,
      status: 'approved',
      decided_at: new Date(0).toISOString(),
    })
    .select('id')
    .single();
  if (e22 || !leaveApp) throw e22 ?? new Error('leave application creation failed');

  return {
    ownerEmail,
    absentEmail,
    password,
    absentName,
    busyName,
    freeName,
    leaveAppId: leaveApp.id as string,
    absentSlotSectionId: sectionA.id as string,
    absentUserId: absentUser.user.id,
    freeUserId: freeUser.user.id,
  };
}

test('an owner covers an absent teacher\'s period, then a cancelled leave flags it for review', async ({ page, browser }) => {
  const { ownerEmail, absentEmail, password, absentName, busyName, freeName, leaveAppId, absentSlotSectionId, absentUserId, freeUserId } = await seedTenant();

  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(ownerEmail);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.goto('/academic-setup/substitutions');
  await page.waitForLoadState('networkidle');

  // The day's absences load as soon as the date is chosen.
  await page.getByTestId('sub-date-input').fill(SUB_DATE);

  // AC1: the absent teacher shows up as needing coverage today.
  const absentButton = page.getByTestId(`absent-teacher-${absentName.replace(/\s+/g, '-')}`);
  await expect(absentButton).toBeVisible();
  await absentButton.click();

  // AC1: their one timetabled period that weekday is listed as uncovered.
  const periodCard = page.getByTestId('sub-period-1');
  await expect(periodCard).toBeVisible();
  await expect(page.getByTestId('sub-status-1')).toHaveText('Uncovered');

  await page.getByTestId('sub-fill-1').click();

  // AC #2: the busy teacher (their own period 1, same clock time, a
  // different section) can't take the cover, so only a count of them is shown.
  const busyCandidate = page.getByTestId(`sub-candidate-${busyName.replace(/\s+/g, '-')}`);
  const freeCandidate = page.getByTestId(`sub-candidate-${freeName.replace(/\s+/g, '-')}`);
  await expect(freeCandidate).toBeVisible();
  await expect(busyCandidate).toHaveCount(0);
  await expect(page.getByTestId('sub-busy-hidden')).toContainText('1 teacher with a class');

  // AC1: filled in 2 taps — the period tap above, and this candidate tap.
  await freeCandidate.click();
  await expect(page.getByText('Substitute assigned.')).toBeVisible();
  await expect(page.getByTestId('sub-status-1')).toContainText(`Covered by ${freeName}`);

  // AC (the master row itself): the original timetable_slot is never
  // touched by any of the above — still owned by the absent teacher, never
  // rewritten to the substitute.
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const { data: masterSlot } = await admin
    .from('timetable_slot')
    .select('staff_id')
    .eq('section_id', absentSlotSectionId)
    .eq('weekday', WEEKDAY)
    .eq('period_no', 1)
    .single();
  expect(masterSlot?.staff_id).toBe(absentUserId);

  // The substitute is told in the app.
  const { data: told } = await admin.from('user_notification').select('title').eq('user_id', freeUserId).eq('kind', 'cover');
  expect(told?.[0]?.title).toMatch(/^You are covering .+ period 1 on /);

  // The cover shows in the history, and counts towards the teacher's share.
  const history = page.getByTestId('cover-history');
  await history.getByTestId('history-from').fill(SUB_DATE);
  await expect(history.getByTestId('history-table')).toContainText(freeName);
  await expect(history.getByTestId('cover-ranking')).toContainText(`${freeName} · 1`);
  const csv = page.waitForEvent('download');
  await history.getByTestId('history-csv').click();
  expect((await csv).suggestedFilename()).toMatch(/^covers-.+\.csv$/);

  // AC #4: the approved leave for this date is cancelled. The leave has
  // already started (its date is the Monday of this week), so since audit
  // HR-04 the teacher can no longer cancel it themself: they are told to
  // ask HR, and the owner cancels it from the staff leave roster.
  const teacherContext = await browser.newContext();
  const teacherPage = await teacherContext.newPage();
  await teacherPage.goto('/login');
  await teacherPage.waitForLoadState('networkidle');
  await teacherPage.getByLabel('Email').fill(absentEmail);
  await teacherPage.getByLabel('Password').fill(password);
  await teacherPage.getByRole('button', { name: 'Sign in' }).click();
  await expect(teacherPage).toHaveURL(/\/dashboard$/);

  await teacherPage.goto('/leave');
  await teacherPage.waitForLoadState('networkidle');
  await expect(teacherPage.getByTestId(`leave-app-status-CASUAL-${SUB_DATE}`)).toHaveText('approved');
  await expect(teacherPage.getByTestId(`leave-started-${leaveAppId}`)).toBeVisible();
  await expect(teacherPage.getByTestId(`leave-cancel-${leaveAppId}`)).toHaveCount(0);

  await page.goto('/leave');
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Staff Leave Roster' }).click();
  await page.getByTestId(`roster-cancel-${leaveAppId}`).click();
  await page.getByTestId('confirm-action').click();
  await expect(page.getByText('Application cancelled successfully.')).toBeVisible();

  await teacherPage.reload();
  await teacherPage.waitForLoadState('networkidle');
  await expect(teacherPage.getByTestId(`leave-app-status-CASUAL-${SUB_DATE}`)).toHaveText('cancelled');

  // AC4: the substitution built against that date is never deleted — it
  // surfaces on the review worklist instead.
  await page.goto('/academic-setup/substitutions');
  await page.waitForLoadState('networkidle');
  await expect(page.getByTestId('sub-review-worklist')).toBeVisible();
  await expect(page.getByTestId('sub-review-worklist')).toContainText(absentName);
  await expect(page.getByTestId('sub-review-worklist')).toContainText(freeName);

  await page.getByTestId('sub-date-input').fill(SUB_DATE);
  await absentButton.click();
  await expect(page.getByTestId('sub-status-1')).toContainText('needs review');

  // The cover can be kept from the review list.
  await page.getByTestId('sub-review-worklist').getByRole('button', { name: 'Keep' }).click();
  await expect(page.getByText('Cover kept.')).toBeVisible();
  await expect(page.getByTestId('sub-review-worklist')).toHaveCount(0);

  // And removed from the period, which is uncovered again.
  await page.getByTestId('sub-remove-1').click();
  await expect(page.getByText('Cover removed.')).toBeVisible();
  await expect(page.getByTestId('sub-status-1')).toHaveText('Uncovered');

  // Cover all periods gives it to the free teacher in one click.
  await page.getByTestId('sub-cover-all').click();
  await expect(page.getByText('Covered 1 period.')).toBeVisible();
  await expect(page.getByTestId('sub-status-1')).toContainText(`Covered by ${freeName}`);

  // A teacher nobody marked away yet is marked absent here and their periods open at once.
  await page.getByTestId('sub-mark-absent-select').selectOption({ label: busyName });
  await page.getByTestId('sub-mark-absent').click();
  await expect(page.getByText(`${busyName} marked absent.`)).toBeVisible();
  await expect(page.getByRole('heading', { name: `${busyName}'s periods` })).toBeVisible();
});
