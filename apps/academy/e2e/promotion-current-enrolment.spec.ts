import { test, expect } from '@playwright/test';
import { pageReady } from './support/ready';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';

// Audit fix ACAD-01: promotion gives every student a second active enrolment
// (next year's) and keeps this year's. Pages used to find two rows where they
// expected one: the profile said "Not enrolled", the strength report counted
// every promoted student twice and the student list showed either class at
// random. This test promotes two students through the real functions and
// checks the pages before and after the school switches session.
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

async function seedPromotedSchool() {
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const runId = randomUUID().slice(0, 8);
  const email = `owner-${runId}@current-enrolment-e2e.test`;
  const password = 'e2e-test-password-123!';

  const { data: tenantId, error: e1 } = await admin.rpc('provision_tenant', {
    p_slug: `current-enrolment-e2e-${runId}`,
    p_legal_name: `Current Enrolment E2E ${runId}`,
    p_owner_email: email,
  });
  if (e1) throw e1;
  const tenant = tenantId as string;
  const { data: created, error: e2 } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (e2 || !created.user) throw e2 ?? new Error('user creation failed');
  const { error: e3 } = await admin.from('app_user').insert({ user_id: created.user.id, tenant_id: tenant, app_role: 'owner', full_name: 'E2E Owner' });
  if (e3) throw e3;

  const { data: campus } = await admin.from('campus').select('id').eq('tenant_id', tenant).single();
  const { data: fromSession } = await admin.from('academic_session').select('id').eq('tenant_id', tenant).single();
  const { data: class9 } = await admin.from('class_level').select('id, name_en').eq('tenant_id', tenant).eq('code', '9').single();
  const { data: class10 } = await admin.from('class_level').select('id, name_en').eq('tenant_id', tenant).eq('code', '10').single();
  if (!campus || !fromSession || !class9 || !class10) throw new Error('school not seeded');

  const start = new Date();
  start.setFullYear(start.getFullYear() + 1);
  const end = new Date(start);
  end.setFullYear(end.getFullYear() + 1);
  end.setDate(end.getDate() - 1);
  const { data: toSession, error: e4 } = await admin
    .from('academic_session')
    .insert({ tenant_id: tenant, campus_id: campus.id, name: 'Next Session', starts_on: start.toISOString().slice(0, 10), ends_on: end.toISOString().slice(0, 10) })
    .select('id')
    .single();
  if (e4 || !toSession) throw e4 ?? new Error('next session not created');

  const { data: fromSection, error: e5 } = await admin
    .from('class_section')
    .insert({ tenant_id: tenant, campus_id: campus.id, session_id: fromSession.id, class_level_id: class9.id, name: 'A', capacity: 40 })
    .select('id')
    .single();
  if (e5 || !fromSection) throw e5 ?? new Error('section not created');
  const { error: e6 } = await admin
    .from('class_section')
    .insert({ tenant_id: tenant, campus_id: campus.id, session_id: toSession.id, class_level_id: class10.id, name: 'A', capacity: 40 });
  if (e6) throw e6;

  // Students, enrolments and the promotion itself go through the owner's own
  // session: those functions read the caller's school and role.
  const owner = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const { error: signInError } = await owner.auth.signInWithPassword({ email, password });
  if (signInError) throw signInError;

  const studentIds: string[] = [];
  for (const name of ['Ayaan Promoted', 'Zoya Promoted']) {
    const { data: id, error } = await owner.rpc('create_student', { p_campus_id: campus.id, p_name_en: name, p_dob: '2012-01-01', p_gender: 'male' });
    if (error || !id) throw error ?? new Error('student not created');
    const { error: eEnrol } = await owner.rpc('enrol_student', { p_section_id: fromSection.id, p_student_id: id as string });
    if (eEnrol) throw eEnrol;
    studentIds.push(id as string);
  }

  const { error: eStart } = await owner.rpc('start_session_rollover', { p_campus_id: campus.id, p_from_session_id: fromSession.id, p_to_session_id: toSession.id });
  if (eStart) throw eStart;
  const { data: run } = await admin.from('session_rollover_run').select('id').eq('to_session_id', toSession.id).single();
  const { error: eRun } = await owner.rpc('execute_rollover_batch', { p_run_id: run!.id });
  if (eRun) throw eRun;

  const { count } = await admin.from('enrolment').select('id', { count: 'exact', head: true }).eq('student_id', studentIds[0]!).eq('status', 'active');
  if (count !== 2) throw new Error(`expected the promoted student to have 2 active enrolments, found ${count}`);

  return { email, password, owner, studentId: studentIds[0]!, toSessionId: toSession.id as string, class9: class9.name_en as string, class10: class10.name_en as string };
}

test('after promotion the profile, strength report and student list show each student once, in the right class', async ({ page }) => {
  const { email, password, owner, studentId, toSessionId, class9, class10 } = await seedPromotedSchool();

  await page.goto('/login');
  await pageReady(page);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  // Promoted, but the school is still in this year's session: the student is in Class 9.
  await page.goto(`/students/${studentId}`);
  await expect(page.getByText(`${class9} · A`).first()).toBeVisible();
  await expect(page.getByText('Not enrolled')).toHaveCount(0);

  await page.goto('/students/reports/strength');
  await expect(page.getByTestId('strength-row')).toHaveCount(1);
  await expect(page.getByTestId('strength-row')).toContainText(class9);
  await expect(page.getByTestId('strength-row').locator('td').last()).toHaveText('2');

  await page.goto('/students');
  await expect(page.locator('[data-testid^="student-row-"]')).toHaveCount(2);
  await expect(page.locator('[data-testid^="student-row-"]').first()).toContainText(`${class9} A`);

  // The school switches to the new session: the same student is now in Class 10, still counted once.
  const { error } = await owner.rpc('set_current_session', { p_session_id: toSessionId });
  expect(error).toBeNull();

  await page.goto(`/students/${studentId}`);
  await expect(page.getByText(`${class10} · A`).first()).toBeVisible();
  await expect(page.getByText('Not enrolled')).toHaveCount(0);

  await page.goto('/students/reports/strength');
  await expect(page.getByTestId('strength-row')).toHaveCount(1);
  await expect(page.getByTestId('strength-row')).toContainText(class10);
  await expect(page.getByTestId('strength-row').locator('td').last()).toHaveText('2');

  await page.goto('/students');
  await expect(page.locator('[data-testid^="student-row-"]')).toHaveCount(2);
  await expect(page.locator('[data-testid^="student-row-"]').first()).toContainText(`${class10} A`);
});
