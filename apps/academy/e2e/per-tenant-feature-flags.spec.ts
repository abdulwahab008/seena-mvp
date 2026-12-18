import { test, expect, type Page } from '@playwright/test';
import { pageReady, showFullMenu } from './support/ready';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';

// FR-A17: the platform team switches a module off for one school. The nav item
// disappears, the module's own RPC starts returning 403 FEATURE_DISABLED, the
// data underneath is untouched, and switching it back on restores both.
//
// A school cannot do this for itself, whatever its role: its Modules screen is
// read-only and set_tenant_feature() refuses everyone who is not on the
// platform_admin table (a school's own Super Admin used to be able to switch
// on modules its plan did not include).
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const PASSWORD = 'e2e-test-password-123!';

const service = () => createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });

async function seedSchool(role: 'super_admin' | 'owner') {
  const admin = service();
  const runId = randomUUID().slice(0, 8);
  const email = `${role}-${runId}@feature-flags-e2e.test`;
  const slug = `feature-flags-${role.replace('_', '-')}-${runId}`;

  const { data: tenantId, error: e1 } = await admin.rpc('provision_tenant', {
    p_slug: slug,
    p_legal_name: `Feature Flags E2E School ${runId}`,
    p_owner_email: email,
  });
  if (e1) throw e1;

  const { data: campus } = await admin.from('campus').select('id').eq('tenant_id', tenantId as string).single();
  const { error: e2 } = await admin.rpc('seed_default_expense_heads', { p_tenant_id: tenantId as string });
  if (e2) throw e2;

  const { data: created, error: e3 } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  if (e3 || !created.user) throw e3 ?? new Error('user creation failed');
  const { error: e4 } = await admin
    .from('app_user')
    .insert({ user_id: created.user.id, tenant_id: tenantId as string, app_role: role, full_name: 'School Admin' });
  if (e4) throw e4;
  const { error: e5 } = await admin
    .from('user_campus')
    .insert({ user_id: created.user.id, tenant_id: tenantId as string, campus_id: campus!.id });
  if (e5) throw e5;

  return { admin, email, tenantId: tenantId as string, slug };
}

async function seedPlatformAdmin() {
  const admin = service();
  const email = `platform-${randomUUID().slice(0, 8)}@feature-flags-e2e.test`;
  const { data, error } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  if (error || !data.user) throw error ?? new Error('user creation failed');
  const { error: insertError } = await admin.from('platform_admin').insert({ user_id: data.user.id });
  if (insertError) throw insertError;
  return email;
}

async function signIn(page: Page, email: string) {
  await page.goto('/login');
  await pageReady(page);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/** The same signed-in session, talking to the database directly rather than through the app. */
async function directClient(email: string) {
  const anon = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
  const { data: signedIn, error } = await anon.auth.signInWithPassword({ email, password: PASSWORD });
  if (error || !signedIn.session) throw error ?? new Error('sign-in failed');
  return createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${signedIn.session.access_token}` } },
  });
}

test('the platform team switches Expenses off for one school: the nav goes, the RPC 403s, the data stays', async ({
  browser,
}) => {
  const { admin, email, tenantId, slug } = await seedSchool('super_admin');
  const platformEmail = await seedPlatformAdmin();

  const { count: headsBefore } = await admin
    .from('expense_head')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId);
  expect(headsBefore).toBeGreaterThan(0);

  // The school: nothing gated yet, so the Expenses section is in the nav.
  const schoolContext = await browser.newContext();
  const school = await schoolContext.newPage();
  await signIn(school, email);
  await expect(school).toHaveURL(/\/dashboard$/);
  await showFullMenu(school);
  await expect(school.getByRole('navigation', { name: 'Main' }).getByText('Expenses')).toBeVisible();

  // Its own Super Admin reads the modules but has nothing to switch.
  await school.goto('/feature-flags');
  await pageReady(school);
  await expect(school.getByTestId('feature-flags-view')).toBeVisible();
  await expect(school.getByTestId('flag-state-module.expenses')).toHaveText('On');
  await expect(school.getByTestId('flag-toggle-module.expenses')).toHaveCount(0);
  await expect(school.getByTestId('plan-select')).toHaveCount(0);

  // The platform team: from the school's card to its plan and modules.
  const platformContext = await browser.newContext();
  const platform = await platformContext.newPage();
  await signIn(platform, platformEmail);
  await expect(platform).toHaveURL(/\/platform$/);
  await platform.getByTestId(`school-${slug}`).getByTestId('school-modules-link').click();
  await expect(platform).toHaveURL(new RegExp(`/platform/schools/${tenantId}/modules$`));
  await expect(platform.getByTestId('school-modules')).toBeVisible();
  await expect(platform.getByTestId('flag-state-module.expenses')).toHaveText('On');

  // AC2/AC3: the switch takes effect on the school's next read, with no redeploy and
  // no re-login, and the nav item goes with it.
  await platform.getByTestId('flag-toggle-module.expenses').click({ force: true });
  await expect(platform.getByTestId('flag-state-module.expenses')).toHaveText('Off');
  await expect(platform.getByTestId('flag-override-module.expenses')).toBeVisible();

  await school.reload();
  await pageReady(school);
  await expect(school.getByTestId('flag-state-module.expenses')).toHaveText('Off');
  await expect(school.getByRole('navigation', { name: 'Main' }).getByText('Expenses')).toHaveCount(0);

  // AC3: hiding the nav is not the control. The module's own SECURITY DEFINER
  // RPC, called straight from a client with the same signed-in session, is
  // refused and writes nothing.
  const asUser = await directClient(email);
  const { error: blocked } = await asUser.rpc('create_expense_head', {
    p_code: 'SNEAK',
    p_name_en: 'Sneak',
    p_name_ur: 'Sneak',
  });
  expect(blocked?.message).toContain('FEATURE_DISABLED');

  const { count: sneaked } = await admin
    .from('expense_head')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId)
    .eq('code', 'SNEAK');
  expect(sneaked).toBe(0);

  // The school cannot switch it back on for itself, even as its Super Admin.
  const { error: selfService } = await asUser.rpc('set_tenant_feature', {
    p_tenant_id: tenantId,
    p_code: 'module.expenses',
    p_enabled: true,
  });
  expect(selfService?.message).toContain('FORBIDDEN');
  const { error: selfPlan } = await asUser.rpc('set_tenant_plan', { p_tenant_id: tenantId, p_plan_code: 'enterprise' });
  expect(selfPlan?.message).toContain('FORBIDDEN');

  // AC4: the module is hidden, not emptied. The rows are still there, and the
  // tenant's own session cannot see them while it is off.
  const { count: headsWhileOff } = await admin
    .from('expense_head')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId);
  expect(headsWhileOff).toBe(headsBefore);

  const { count: visibleWhileOff } = await asUser
    .from('expense_head')
    .select('id', { count: 'exact', head: true });
  expect(visibleWhileOff).toBe(0);

  // AC4: back on, and everything returns exactly as it was.
  await platform.getByTestId('flag-toggle-module.expenses').click({ force: true });
  await expect(platform.getByTestId('flag-state-module.expenses')).toHaveText('On');

  await school.reload();
  await pageReady(school);
  await expect(school.getByTestId('flag-state-module.expenses')).toHaveText('On');
  await expect(school.getByRole('navigation', { name: 'Main' }).getByText('Expenses')).toBeVisible();

  // Every module has a tick box. Unticking Library takes it out of the school's menu and closes its pages.
  await expect(school.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Library', exact: true })).toBeVisible();
  await platform.getByTestId('flag-toggle-module.library').click({ force: true });
  await expect(platform.getByTestId('flag-state-module.library')).toHaveText('Off');
  await school.goto('/library/circulation');
  await expect(school.getByRole('heading', { name: 'Library is switched off' })).toBeVisible();
  await expect(school.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Library', exact: true })).toHaveCount(0);
  await platform.getByTestId('flag-toggle-module.library').click({ force: true });
  await expect(platform.getByTestId('flag-state-module.library')).toHaveText('On');

  const { count: visibleAfter } = await asUser
    .from('expense_head')
    .select('id', { count: 'exact', head: true });
  expect(visibleAfter).toBe(headsBefore);

  await schoolContext.close();
  await platformContext.close();
});

test('an owner sees the resolved modules read-only and cannot toggle one', async ({ page }) => {
  const { email, tenantId } = await seedSchool('owner');

  await signIn(page, email);
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.goto('/feature-flags');
  await pageReady(page);
  await expect(page.getByTestId('flag-state-module.expenses')).toHaveText('On');
  await expect(page.getByTestId('flag-toggle-module.expenses')).toHaveCount(0);
  await expect(page.getByTestId('plan-select')).toHaveCount(0);

  // The refusal is server-side, not just an absent button.
  const asOwner = await directClient(email);
  const { error } = await asOwner.rpc('set_tenant_feature', {
    p_tenant_id: tenantId,
    p_code: 'module.expenses',
    p_enabled: false,
  });
  expect(error?.message).toContain('FORBIDDEN');
});

test('a school admin cannot open another school’s plan and modules page', async ({ page }) => {
  const { email, tenantId } = await seedSchool('super_admin');

  await signIn(page, email);
  await expect(page).toHaveURL(/\/dashboard$/);

  // The platform console answers "not found" to everyone who is not on the platform team.
  const response = await page.goto(`/platform/schools/${tenantId}/modules`);
  expect(response?.status()).toBe(404);
  await expect(page.getByTestId('school-modules')).toHaveCount(0);
});
