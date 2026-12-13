import { test, expect } from '@playwright/test';
import { pageReady } from './support/ready';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { todayPk } from './support/today';

// Audit fixes ACAD-07 to ACAD-10 and ACAD-15, seen from the screens:
//  - a pupil on approved leave is shown as such and saved as excused,
//  - a date that has not come, and a weekly off day, have no register,
//  - a register nobody took can be filled in once, with a reason, by the office,
//  - the monthly summary shows the days the register was taken beside the school days,
//  - switching the school year asks first when pupils have not been moved.

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const PASSWORD = 'e2e-test-password-123!';

const addDays = (iso: string, n: number): string => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** Monday = 1 … Sunday = 7, the way the campus stores its school days. */
const isoWeekday = (iso: string): number => new Date(`${iso}T00:00:00Z`).getUTCDay() || 7;

async function seedSchool(label: string) {
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const runId = randomUUID().slice(0, 8);
  const email = `owner-${runId}@${label}-e2e.test`;
  const today = todayPk();

  const { data: tenantId, error: e1 } = await admin.rpc('provision_tenant', {
    p_slug: `${label}-e2e-${runId}`,
    p_legal_name: `${label} E2E School ${runId}`,
    p_owner_email: email,
  });
  if (e1) throw e1;
  const tenant = tenantId as string;
  const { data: created, error: e2 } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  if (e2 || !created.user) throw e2 ?? new Error('user creation failed');
  const { error: e3 } = await admin.from('app_user').insert({ user_id: created.user.id, tenant_id: tenant, app_role: 'owner', full_name: 'E2E Owner' });
  if (e3) throw e3;

  const { data: campus } = await admin.from('campus').select('id').eq('tenant_id', tenant).single();
  // Every day is a school day to begin with, so the test passes whatever day it runs.
  await admin.from('campus').update({ working_days: [1, 2, 3, 4, 5, 6, 7] }).eq('id', campus!.id);
  const { data: session } = await admin.from('academic_session').select('id, starts_on, ends_on, name').eq('tenant_id', tenant).single();
  // The days just before today must be inside the school year, also in the first days of April.
  await admin.from('academic_session').update({ starts_on: addDays(session!.starts_on as string, -40) }).eq('id', session!.id);
  const { data: classLevel } = await admin.from('class_level').select('id').eq('tenant_id', tenant).eq('code', '1').single();
  const { data: section, error: e4 } = await admin
    .from('class_section')
    .insert({ tenant_id: tenant, campus_id: campus!.id, session_id: session!.id, class_level_id: classLevel!.id, name: 'A', capacity: 10 })
    .select('id')
    .single();
  if (e4) throw e4;
  const { error: e5 } = await admin.from('attendance_policy').insert({
    tenant_id: tenant,
    campus_id: campus!.id,
    session_id: session!.id,
    start_time: '08:00',
    late_threshold_minutes: 15,
    lock_window_hours: 24,
  });
  if (e5) throw e5;

  // Admitting and enrolling check who is asking, so they go through the owner's own sign-in.
  const owner$ = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const { error: e6 } = await owner$.auth.signInWithPassword({ email, password: PASSWORD });
  if (e6) throw e6;
  const enrolments: Record<string, string> = {};
  for (const name of ['Plain Kid', 'Leave Kid']) {
    const { data: studentId, error: e7 } = await owner$.rpc('create_student', { p_campus_id: campus!.id, p_name_en: name, p_dob: '2015-04-12', p_gender: 'male' });
    if (e7) throw e7;
    const { data: enrolmentId, error: e8 } = await owner$.rpc('enrol_student', { p_section_id: section!.id, p_student_id: studentId as string });
    if (e8) throw e8;
    enrolments[name] = enrolmentId as string;
  }
  // They have been in the class for a month, so the days just past are theirs too.
  await admin.from('enrolment').update({ joined_on: addDays(today, -30) }).in('id', Object.values(enrolments));

  return {
    admin,
    tenant,
    campusId: campus!.id as string,
    session: session as { id: string; starts_on: string; ends_on: string; name: string },
    sectionId: section!.id as string,
    ownerUserId: created.user.id,
    email,
    enrolments,
    today,
    runId,
  };
}

async function signIn(page: import('@playwright/test').Page, email: string) {
  await page.goto('/login');
  await pageReady(page);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

test('the register knows about leave, days with no school, and a day nobody marked', async ({ page }) => {
  const s = await seedSchool('att-rules');
  const plain = s.enrolments['Plain Kid']!;
  const onLeave = s.enrolments['Leave Kid']!;

  // The office approved leave for one pupil, for today.
  const { error: leaveError } = await s.admin.from('student_leave_application').insert({
    tenant_id: s.tenant,
    campus_id: s.campusId,
    session_id: s.session.id,
    enrolment_id: onLeave,
    applied_by_user_id: s.ownerUserId,
    applied_via: 'office',
    from_date: s.today,
    to_date: s.today,
    reason_category: 'medical',
    status: 'approved',
  });
  expect(leaveError).toBeNull();

  await signIn(page, s.email);

  // ── Today: the pupil on leave is labelled, starts as excused, and is saved that way ──
  await page.goto(`/attendance/register?section=${s.sectionId}`);
  await expect(page.locator('[data-testid^="register-row-"]')).toHaveCount(2);
  await expect(page.getByTestId(`register-on-leave-${onLeave}`)).toHaveText('On approved leave');
  await expect(page.getByTestId(`register-on-leave-${plain}`)).toHaveCount(0);
  await expect(page.getByTestId(`register-row-${onLeave}`).getByTestId('register-status-tap')).toHaveText('excused');
  await expect(page.getByTestId(`register-row-${plain}`).getByTestId('register-status-tap')).toHaveText('present');
  await page.getByTestId('register-save').click();
  await expect(page.getByText('Register saved — 2 student(s).')).toBeVisible();
  const { data: todayMarks } = await s.admin.from('attendance_day').select('enrolment_id, status').eq('section_id', s.sectionId).eq('attendance_date', s.today);
  expect(Object.fromEntries((todayMarks ?? []).map((m) => [m.enrolment_id, m.status]))).toEqual({ [plain]: 'present', [onLeave]: 'excused' });

  // ── Tomorrow has not come: no list, no Save ──
  await page.goto(`/attendance/register?section=${s.sectionId}&date=${addDays(s.today, 1)}`);
  await expect(page.getByTestId('register-dayblock-banner')).toContainText('has not come yet');
  await expect(page.locator('[data-testid^="register-row-"]')).toHaveCount(0);
  await expect(page.getByTestId('register-save')).toHaveCount(0);

  // ── A weekly off day: the campus stops working on yesterday's weekday ──
  const yesterday = addDays(s.today, -1);
  const schoolDays = [1, 2, 3, 4, 5, 6, 7].filter((d) => d !== isoWeekday(yesterday));
  await s.admin.from('campus').update({ working_days: schoolDays }).eq('id', s.campusId);
  await page.goto(`/attendance/register?section=${s.sectionId}&date=${yesterday}`);
  await expect(page.getByTestId('register-dayblock-banner')).toContainText('not a school day');
  await expect(page.getByTestId('register-save')).toHaveCount(0);
  await expect(page.getByTestId('register-backfill-offer')).toHaveCount(0);

  // ── Three days ago nobody took the register, and the day is locked by now ──
  const missed = addDays(s.today, -3);
  await page.goto(`/attendance/register?section=${s.sectionId}&date=${missed}`);
  await expect(page.getByTestId('register-locked-banner')).toBeVisible();
  await expect(page.getByTestId('register-backfill-offer')).toContainText('2 student(s) have no mark for this day');
  await page.getByTestId('register-backfill-open').click();
  // One tap: present → absent.
  await page.getByTestId(`register-row-${onLeave}`).getByTestId('register-status-tap').click();
  await expect(page.getByTestId(`register-row-${onLeave}`).getByTestId('register-status-tap')).toHaveText('absent');
  // A reason is required before it can be saved.
  await expect(page.getByTestId('register-backfill-save')).toBeDisabled();
  await page.getByTestId('register-backfill-reason').fill('Class teacher was away and no cover was arranged');
  await page.getByTestId('register-backfill-save').click();
  await expect(page.getByText('Missed register filled in — 2 student(s).')).toBeVisible();

  const { data: missedMarks } = await s.admin.from('attendance_day').select('enrolment_id, status, source').eq('section_id', s.sectionId).eq('attendance_date', missed);
  expect(Object.fromEntries((missedMarks ?? []).map((m) => [m.enrolment_id, `${m.status}/${m.source}`]))).toEqual({
    [plain]: 'present/correction',
    [onLeave]: 'absent/correction',
  });
  const { data: trail } = await s.admin.from('attendance_audit').select('reason').eq('attendance_date', missed).in('enrolment_id', [plain, onLeave]);
  expect(trail).toHaveLength(2);
  expect(trail!.every((t) => (t.reason as string).startsWith('Missed register filled in:'))).toBe(true);
  // It is filled in now: the offer is gone and the marks are read-only again.
  await expect(page.getByTestId('register-backfill-offer')).toHaveCount(0);
  await expect(page.getByTestId(`register-current-status-${onLeave}`)).toHaveText('absent');

  // ── The monthly summary shows the days the register was taken, and the percentage is over those ──
  await page.goto('/attendance/monthly-summary');
  await pageReady(page);
  await page.getByTestId('summary-recompute').click();
  await expect(page.getByTestId('summary-formula')).toContainText('days the register was taken');
  // Present on every day that was marked: 100%, however many school days have gone by.
  await expect(page.getByTestId(`summary-pct-${plain}`)).toHaveText('100%');
  await expect(page.getByTestId(`summary-marked-${plain}`)).toHaveText(/^[12]/);
});

test('switching the school year asks first when students have not been moved', async ({ page }) => {
  const s = await seedSchool('year-switch');

  // Next year exists, but nothing has been set up in it and nobody has been promoted.
  const nextName = `Next ${s.runId}`;
  const { data: next, error: nextError } = await s.admin
    .from('academic_session')
    .insert({
      tenant_id: s.tenant,
      campus_id: s.campusId,
      name: nextName,
      starts_on: addDays(s.session.ends_on, 1),
      ends_on: addDays(s.session.ends_on, 365),
      is_current: false,
      status: 'planned',
    })
    .select('id')
    .single();
  expect(nextError).toBeNull();

  await signIn(page, s.email);
  await page.goto('/sessions');
  await page.getByTestId(`session-make-current-${nextName}`).click();

  // Nothing is switched yet: the owner is told what would be left behind.
  await expect(page.getByTestId('session-switch-warning')).toBeVisible();
  await expect(page.getByTestId('session-switch-not-moved')).toContainText('2 active students are still in');
  await expect(page.getByTestId('session-switch-warning')).toContainText('has no sections yet');
  const { data: before } = await s.admin.from('academic_session').select('is_current').eq('id', next!.id).single();
  expect(before?.is_current).toBe(false);

  await page.getByRole('button', { name: 'Not now' }).click();
  await expect(page.getByTestId('session-switch-warning')).toHaveCount(0);

  // Going ahead takes a second, deliberate press.
  await page.getByTestId(`session-make-current-${nextName}`).click();
  await page.getByTestId('session-switch-confirm').click();
  await expect(page.getByText(`${nextName} is now the current school year.`)).toBeVisible();
  const { data: after } = await s.admin.from('academic_session').select('id, is_current').eq('tenant_id', s.tenant);
  expect(after?.find((r) => r.id === next!.id)?.is_current).toBe(true);
  expect(after?.find((r) => r.id === s.session.id)?.is_current).toBe(false);
});
