import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';

// Audit findings HR-07 and HR-15: the Roles screen.
//
// It used to offer "custom roles" built from a list of permissions. Nothing in the app read those
// permissions, so a custom role changed nothing and there was no screen to give one to anyone.
// The screen now shows what each built-in role opens (drawn from the menu), including the two
// roles schools were missing, and only lets earlier custom roles be removed. The database rules
// of FR-A11 are unchanged and still checked here: a role cannot be given a permission its maker
// does not hold, and a role someone holds cannot be deleted.
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

async function seed() {
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const runId = randomUUID().slice(0, 8);
  const password = 'e2e-test-password-123!';
  const principalEmail = `principal-${runId}@custom-role-e2e.test`;
  const holderEmail = `holder-${runId}@custom-role-e2e.test`;

  const { data: tenantId, error: e1 } = await admin.rpc('provision_tenant', {
    p_slug: `custom-role-e2e-${runId}`,
    p_legal_name: `Custom Role E2E School ${runId}`,
    p_owner_email: principalEmail,
  });
  if (e1) throw e1;

  const { data: campus } = await admin.from('campus').select('id').eq('tenant_id', tenantId as string).single();

  const users: Record<string, string> = {};
  for (const [email, appRole] of [
    [principalEmail, 'principal'],
    [holderEmail, 'subject_teacher'],
  ] as const) {
    const { data: created, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (error || !created.user) throw error ?? new Error('user creation failed');
    users[email] = created.user.id;
    const { error: e2 } = await admin
      .from('app_user')
      .insert({ user_id: created.user.id, tenant_id: tenantId as string, app_role: appRole, full_name: email });
    if (e2) throw e2;
    const { error: e3 } = await admin
      .from('user_campus')
      .insert({ user_id: created.user.id, tenant_id: tenantId as string, campus_id: campus!.id });
    if (e3) throw e3;
  }

  return { principalEmail, password, tenantId: tenantId as string, holderId: users[holderEmail]!, admin };
}

test('the Roles screen shows what each built-in role opens, offers no custom roles, and lets an earlier one be removed', async ({ page }) => {
  const { principalEmail, password, tenantId, holderId, admin } = await seed();

  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(principalEmail);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.goto('/roles');
  await page.waitForLoadState('networkidle');
  await expect(page.getByTestId('roles-view')).toBeVisible();

  // 1. No custom roles are offered, and a school that never made one is not told about them.
  await expect(page.getByTestId('new-role')).toHaveCount(0);
  await expect(page.getByTestId('earlier-custom-roles')).toHaveCount(0);

  // 2. Each built-in role, with how many people hold it.
  await expect(page.getByTestId('role-people-principal')).toHaveText('1 person');
  await expect(page.getByTestId('role-people-subject_teacher')).toHaveText('1 person');
  await expect(page.getByTestId('role-people-storekeeper')).toHaveText('0 people');

  // 3. What a role opens is what its menu shows. The two roles schools were missing are there.
  const pagesOf = async (role: string) => {
    await page.getByTestId(`role-reach-${role}`).getByText('Show the pages').click();
    return page.getByTestId(`role-pages-${role}`);
  };
  const storekeeper = await pagesOf('storekeeper');
  await expect(storekeeper).toContainText('Stores and Stock');
  await expect(storekeeper).toContainText('Counter Sales');
  await expect(storekeeper).not.toContainText('Shop Profit');
  const warden = await pagesOf('hostel_warden');
  await expect(warden).toContainText('Roll Call');
  await expect(warden).not.toContainText('Hostel & Mess Fees');
  // An accountant has the hostel's fees and not its roll call; the menu used to offer both.
  const accountant = await pagesOf('accountant');
  await expect(accountant).toContainText('Hostel & Mess Fees');
  await expect(accountant).not.toContainText('Roll Call');
  await expect(await pagesOf('librarian')).toContainText('Circulation Desk');

  // 4. The database rules are as they were. Called directly, with no screen in the way, a role
  // still cannot be given a permission its maker does not hold. Signing in on its own client:
  // signInWithPassword would otherwise replace the service-role token on `admin`.
  const anon = createClient(SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false },
  });
  const { data: session } = await anon.auth.signInWithPassword({ email: principalEmail, password });
  const asPrincipal = createClient(SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${session.session!.access_token}` } },
  });
  const { error: escalation } = await asPrincipal.rpc('create_custom_role', {
    p_name: 'Bursar',
    p_permission_codes: ['student.read', 'tenant.billing.manage'],
  });
  expect(escalation?.message).toContain('PERMISSION_ESCALATION');

  // 5. A custom role made before this change is listed, with what it really does, and can be removed.
  const { error: made } = await asPrincipal.rpc('create_custom_role', { p_name: 'Coordinator', p_permission_codes: ['student.read', 'attendance.read'] });
  expect(made).toBeNull();
  const { data: role } = await admin.from('role').select('id').eq('tenant_id', tenantId).eq('code', 'coordinator').single();
  const { error: assignError } = await admin.from('app_user').update({ custom_role_id: role!.id }).eq('user_id', holderId);
  expect(assignError).toBeNull();

  await page.reload();
  await page.waitForLoadState('networkidle');
  await expect(page.getByTestId('earlier-custom-roles')).toContainText('a custom role changed nothing');
  await expect(page.getByTestId('role-holders-coordinator')).toContainText('1 person · 2 permissions listed');
  // Holding it changed nothing about what the teacher is counted as.
  await expect(page.getByTestId('role-people-subject_teacher')).toHaveText('1 person');

  // While someone holds it, it cannot be removed; taking it off them is offered.
  await page.getByTestId('delete-role-coordinator').click();
  await expect(page.getByText('1 person has Coordinator.', { exact: false })).toBeVisible();
  await page.getByTestId('reassign-holders').click();
  await expect(page.getByTestId('role-holders-coordinator')).toContainText('0 people');

  await page.getByTestId('delete-role-coordinator').click();
  await expect(page.getByTestId('earlier-custom-roles')).toHaveCount(0);
});
