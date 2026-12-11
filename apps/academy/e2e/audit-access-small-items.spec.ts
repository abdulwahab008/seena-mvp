import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { HR_SEED_PASSWORD, seedHrTenant, signInAs, userClient } from './support/hr-seed';

// Audit fixes AUTH-11, AUTH-12, AUTH-13, API-16 and PORTAL-08, seen from outside.

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321';

test('a path that ends in .png goes through the gate like any other', async ({ request }) => {
  // The gate used to skip every path ending in an image extension.
  const api = await request.get('/api/no-such-thing.png', { maxRedirects: 0 });
  expect(api.status()).toBe(401);
  const pageLike = await request.get('/students/whoever.png', { maxRedirects: 0 });
  expect([302, 307]).toContain(pageLike.status());
  expect(pageLike.headers()['location']).toContain('/login');
  // The app's own icons are still served to anyone.
  expect((await request.get('/icons/icon-192.png')).status()).toBe(200);
  expect((await request.get('/icon.svg')).status()).toBe(200);
});

test('a GR number signs in to its own school, and a wrong sign-in says the same thing whoever was named', async ({ page }) => {
  test.setTimeout(150000);
  const a = await seedHrTenant('gr-scope-a');
  const b = await seedHrTenant('gr-scope-b');
  const gr = `GR-${a.runId}`;
  const slugA = `gr-scope-a-${a.runId}`;

  // The same GR number in two schools, each with a student login.
  async function student(seed: typeof a, label: string) {
    const email = `student-${seed.runId}@${label}.students.test`;
    const { data: user, error } = await seed.db.auth.admin.createUser({ email, password: HR_SEED_PASSWORD, email_confirm: true });
    if (error) throw new Error(error.message);
    const { data: row, error: serr } = await seed.db
      .from('student')
      .insert({ tenant_id: seed.tenantId, campus_id: seed.campusId, gr_number: gr, name_en: `Pupil ${label}`, dob: '2012-01-01', gender: 'male', status: 'active' })
      .select('id')
      .single();
    if (serr) throw new Error(serr.message);
    await seed.db.from('app_user').insert({ user_id: user.user!.id, tenant_id: seed.tenantId, app_role: 'student', full_name: `Pupil ${label}` });
    const { error: perr } = await seed.db
      .from('student_portal_account')
      .insert({ tenant_id: seed.tenantId, campus_id: seed.campusId, student_id: row!.id, user_id: user.user!.id, must_change_password: false });
    if (perr) throw new Error(perr.message);
    return email;
  }
  const emailA = await student(a, 'a');
  await student(b, 'b');

  // The database names school A's student for school A's code, and nobody without a code.
  const scoped = await a.db.rpc('resolve_student_login_at', { p_identifier: gr, p_school_code: slugA });
  expect(scoped.data).toBe(emailA);
  const anywhere = await a.db.rpc('resolve_student_login_at', { p_identifier: gr });
  expect(anywhere.data).toBeNull();
  // A signed-in user cannot run the lookup.
  const owner$ = await userClient(a.owner.email);
  expect((await owner$.rpc('resolve_student_login_at', { p_identifier: gr, p_school_code: slugA })).error).not.toBeNull();

  // On the plain sign-in page the shared number names nobody; the message is the one an unknown
  // name gets, word for word.
  const message = async (name: string) => {
    await page.goto('/login');
    await page.waitForLoadState('networkidle');
    await page.getByLabel('Email').fill(name);
    await page.getByLabel('Password').fill('not-the-password-1!');
    await page.getByRole('button', { name: 'Sign in' }).click();
    const alert = page.getByRole('alert').filter({ hasText: 'did not match' });
    await expect(alert).toBeVisible();
    return (await alert.innerText()).trim();
  };
  const username = `u${a.runId}`;
  const staff = await a.mkUser('named', 'accountant');
  await a.db.from('app_user').update({ username }).eq('user_id', staff.userId);
  const forKnown = await message(username);
  const forUnknown = await message(`nobody${randomUUID().slice(0, 8)}`);
  const forShared = await message(gr);
  expect(forKnown).toBe(forUnknown);
  expect(forShared).toBe(forUnknown);
  expect(forUnknown).toContain('username@school-code');

  // Typed as GR@school-code, with the right password, it is school A's student who signs in.
  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(`${gr}@${slugA}`);
  await page.getByLabel('Password').fill(HR_SEED_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/login/);
  const anon = createClient(SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  const { data: session } = await anon.auth.signInWithPassword({ email: emailA, password: HR_SEED_PASSWORD });
  expect(session.user).not.toBeNull();
});

test('asking for a sign-in code answers the same for a number with no account, at home or abroad', async ({ page }) => {
  const db = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const local = `0345${String(Math.floor(1000000 + Math.random() * 8999999))}`;
  const localE164 = `+92${local.slice(1)}`;
  const abroad = `+97150${String(Math.floor(1000000 + Math.random() * 8999999))}`;

  for (const [typed, shown] of [
    [local, localE164],
    [abroad.replace('+971', '+971 '), abroad],
  ] as const) {
    await page.goto('/login/otp');
    await page.waitForLoadState('networkidle');
    await page.getByLabel('Mobile number').fill(typed);
    await page.getByRole('button', { name: 'Send code' }).click();
    // No "there is no such account": the next screen, with a sentence that promises nothing.
    await expect(page.getByTestId('otp-sent-note')).toHaveText(`If ${shown} is registered with a school, a 6-digit code is on its way by SMS.`);
    await page.getByLabel('6-digit code').fill('000000');
    await page.getByRole('button', { name: 'Verify and sign in' }).click();
    await expect(page.getByText('Incorrect or expired code.')).toBeVisible();
    const { count } = await db.from('otp_attempt').select('id', { count: 'exact', head: true }).eq('phone_e164', shown);
    expect(count).toBe(2);
  }

  // A number with no country code is still refused, and told how to write one from abroad.
  await page.goto('/login/otp');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Mobile number').fill('971501234567');
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'country code' })).toContainText('start with + and the country code');
});

test('staff documents and census files are checked before and after the upload, and the office sees paused sign-ups', async ({ page }) => {
  test.setTimeout(150000);
  const { db, tenantId, campusId, runId, mkUser, owner } = await seedHrTenant('small-access');
  const teacher = await mkUser('teacher', 'subject_teacher', { staff: {} });
  const colleague = await mkUser('colleague', 'subject_teacher', { staff: {} });
  const teacher$ = await userClient(teacher.email);
  const owner$ = await userClient(owner.email);

  // AUTH-12: the question the upload screens now ask before writing a file.
  expect((await teacher$.rpc('staff_document_folder', { p_staff_id: teacher.userId })).data).toBe(teacher.userId);
  expect((await teacher$.rpc('staff_document_folder', { p_staff_id: colleague.userId })).error?.message).toContain('FORBIDDEN');
  expect((await teacher$.rpc('staff_document_folder', { p_staff_id: teacher.userId, p_compliance: true })).error?.message).toContain('FORBIDDEN');
  // And a scan can only be registered in the folder of the person it is filed against.
  const stolen = await teacher$.rpc('add_staff_document', { p_staff_id: teacher.userId, p_label: 'Mine', p_storage_path: `${colleague.userId}/${randomUUID()}.pdf` });
  expect(stolen.error?.message).toContain('FILE_PATH_INVALID');
  const own = await teacher$.rpc('add_staff_document', { p_staff_id: teacher.userId, p_label: 'Mine', p_storage_path: `${teacher.userId}/${randomUUID()}.pdf` });
  expect(own.error).toBeNull();

  // AUTH-11: a census return cannot be pointed at a file outside its own folder, and a row that
  // already points elsewhere is not served.
  const { data: run } = await db
    .from('census_return_run')
    .insert({ tenant_id: tenantId, campus_id: campusId, framework: 'punjab_emis', census_date: '2026-03-01', status: 'done' })
    .select('id')
    .single();
  const sha = 'a'.repeat(64);
  const elsewhere = await owner$.rpc('attach_census_file', { p_run_id: run!.id, p_file_path: `${randomUUID()}/${randomUUID()}/punjab_emis-2026-03-01-${run!.id}.csv`, p_sha256: sha });
  expect(elsewhere.error?.message).toContain('FILE_PATH_INVALID');
  const goodPath = `${tenantId}/${campusId}/punjab_emis-2026-03-01-${run!.id}.csv`;
  await db.storage.from('census-returns').upload(goodPath, new Blob(['class,boys,girls\n1,10,12\n'], { type: 'text/csv' }), { contentType: 'text/csv', upsert: true });
  expect((await owner$.rpc('attach_census_file', { p_run_id: run!.id, p_file_path: goodPath, p_sha256: sha })).error).toBeNull();

  await signInAs(page, owner.email);
  const good = await page.request.get(`/api/census-returns/${run!.id}/download`);
  expect(good.status()).toBe(200);
  expect(await good.text()).toContain('class,boys,girls');
  // A row written before the check existed, pointing at another folder: not served.
  await db.from('census_return_run').update({ file_path: `${randomUUID()}/${campusId}/punjab_emis-2026-03-01-${run!.id}.csv` }).eq('id', run!.id);
  expect((await page.request.get(`/api/census-returns/${run!.id}/download`)).status()).toBe(404);

  // PORTAL-08: ten wrong tries on one child pause the public sign-up, and the office is told.
  const { data: child } = await db
    .from('student')
    .insert({ tenant_id: tenantId, campus_id: campusId, gr_number: `7${runId.replace(/\D/g, '').padEnd(5, '3').slice(0, 5)}`, name_en: 'Paused Child', dob: '2014-01-01', gender: 'female', status: 'active' })
    .select('id, gr_number, gr_digits')
    .single();
  const slug = `small-access-${runId}`;
  for (let i = 0; i < 10; i += 1) {
    const r = await db.rpc('start_guardian_claim', {
      p_school_code: slug, p_gr_no: child!.gr_number, p_cnic_last6: String(100000 + i), p_device_hash: `e2e-device-${runId}-${i}-0000000000`, p_network_hash: `e2e-network-${runId}-${i}`,
    });
    expect((r.data as { status: string }).status).toBe('not_found');
  }
  const eleventh = await db.rpc('start_guardian_claim', {
    p_school_code: slug, p_gr_no: child!.gr_number, p_cnic_last6: '123456', p_device_hash: `e2e-device-${runId}-fresh-0000000000`, p_network_hash: `e2e-network-${runId}-fresh`,
  });
  expect((eleventh.data as { status: string }).status).toBe('locked');

  await page.goto('/admissions/guardian-claims');
  const paused = page.getByTestId('claims-paused');
  await expect(paused).toContainText('Sign-up paused right now (1)');
  await expect(paused).toContainText('Paused Child');
  await expect(paused.getByRole('link', { name: 'Open child' })).toHaveAttribute('href', `/students/${child!.id}`);
});
