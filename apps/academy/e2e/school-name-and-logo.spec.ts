import { test, expect } from '@playwright/test';
import { pageReady } from './support/ready';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { makeSolidPng } from './fixtures/png';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const PASSWORD = 'e2e-test-password-123!';

test('the owner names the school and uploads its logo, and both show in the app, on its sign-in page and in the parent portal', async ({ page }) => {
  const db = createClient(SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const runId = randomUUID().slice(0, 8);
  const slug = `brandname-${runId}`;
  const ownerEmail = `owner-${runId}@brandname-e2e.test`;
  const { data: tenantId, error: e1 } = await db.rpc('provision_tenant', { p_slug: slug, p_legal_name: `Old Name ${runId}`, p_owner_email: ownerEmail });
  if (e1) throw e1;
  const { data: owner } = await db.auth.admin.createUser({ email: ownerEmail, password: PASSWORD, email_confirm: true });
  await db.from('app_user').insert({ user_id: owner.user!.id, tenant_id: tenantId as string, app_role: 'owner', full_name: 'Owner' });
  const parentEmail = `parent-${runId}@brandname-e2e.test`;
  const { data: parent } = await db.auth.admin.createUser({ email: parentEmail, password: PASSWORD, email_confirm: true });
  await db.from('guardian').insert({ tenant_id: tenantId as string, name_en: 'Parent', auth_user_id: parent.user!.id });
  const name = `Seena Academy Sohawa ${runId}`;
  const principalEmail = `principal-${runId}@brandname-e2e.test`;
  const { data: principal } = await db.auth.admin.createUser({ email: principalEmail, password: PASSWORD, email_confirm: true });
  await db.from('app_user').insert({ user_id: principal.user!.id, tenant_id: tenantId as string, app_role: 'principal', full_name: 'Principal' });
  const { data: campus } = await db.from('campus').select('id').eq('tenant_id', tenantId as string).limit(1).single();
  await db.from('user_campus').insert({ user_id: principal.user!.id, tenant_id: tenantId as string, campus_id: campus!.id });

  const signIn = async (email: string, path = '/login') => {
    await page.goto(path);
    await pageReady(page);
    await page.getByLabel(/^Email/).fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
  };

  await signIn(ownerEmail);
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto('/branding');
  await page.getByLabel('School name', { exact: true }).fill(name);
  await page.getByLabel('School name in Urdu (optional)').fill('سینا اکیڈمی');
  await page.getByTestId('save-school-name').click();
  await expect(page.getByText('School name saved.')).toBeVisible();
  await page.getByTestId('branding-file-input-logo').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: makeSolidPng(800, 600) });
  await expect(page.getByText('Picture uploaded.')).toBeVisible();
  await expect(page.getByTestId('branding-header-preview')).toContainText(name);

  await page.goto('/dashboard');
  const sidebar = page.locator('aside');
  await expect(sidebar).toContainText(name);
  await expect(sidebar.getByTestId('school-logo')).toHaveAttribute('src', /\/storage\/v1\/object\/sign\/branding\//);

  // The school's own sign-in link, before anyone signs in.
  await page.context().clearCookies();
  await page.goto(`/login?school=${slug}`);
  await expect(page.getByRole('heading', { name: `Sign in to ${name}` }).or(page.getByText(`Sign in to ${name}`))).toBeVisible();
  await expect(page.getByTestId('school-logo').locator('visible=true')).toHaveCount(1);

  await signIn(parentEmail, `/login?school=${slug}`);
  await expect(page).toHaveURL(/\/portal\//);
  await expect(page.getByTestId('portal-school')).toContainText(name);
  await expect(page.getByTestId('portal-school').getByTestId('school-logo')).toBeVisible();

  // Branding is the owner's: a principal has no Branding tab and is told the page is not theirs.
  await page.context().clearCookies();
  await signIn(principalEmail);
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.locator('aside')).toContainText(name);
  await page.goto('/branding');
  await expect(page.getByTestId('no-access-screen')).toContainText('School branding is not part of your role');
  await page.goto('/onboarding');
  await expect(page.getByRole('link', { name: 'Name & logo', exact: true })).toHaveCount(0);
});
