import { test, expect } from '@playwright/test';
import { seedFreshOwner } from './fixtures/fresh-owner';

// Audit PLAT-04: every response carries the fixed security headers, and every page carries a content
// security policy that runs only the app's own scripts.
const FIXED = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
  'strict-transport-security': 'max-age=63072000; includeSubDomains',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()',
};

test('pages and API routes carry the security headers', async ({ request }) => {
  const page = await request.get('/login');
  expect(page.status()).toBe(200);
  for (const [name, value] of Object.entries(FIXED)) expect(page.headers()[name], name).toBe(value);
  expect(page.headers()['x-powered-by']).toBeUndefined();

  const policy = page.headers()['content-security-policy'] ?? '';
  const nonce = policy.match(/'nonce-([^']+)'/)?.[1];
  expect(nonce, 'the policy names a one-time value').toBeTruthy();
  expect(policy).toContain("default-src 'self'");
  expect(policy).toContain(`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`);
  expect(policy).toContain("object-src 'none'");
  expect(policy).toContain("frame-ancestors 'none'");
  expect(policy).toContain("base-uri 'self'");
  expect(policy).toContain("form-action 'self'");
  expect(policy).not.toContain("'unsafe-eval'");

  // Every script in the page is marked with that value, and the value changes with each response.
  const html = await page.text();
  const scripts = html.match(/<script\b[^>]*>/g) ?? [];
  expect(scripts.length).toBeGreaterThan(0);
  for (const tag of scripts) expect(tag, tag).toContain(`nonce="${nonce}"`);
  const second = await request.get('/login');
  expect(second.headers()['content-security-policy']).not.toBe(policy);

  const api = await request.get('/api/health');
  for (const [name, value] of Object.entries(FIXED)) expect(api.headers()[name], `api ${name}`).toBe(value);
  expect(api.headers()['x-powered-by']).toBeUndefined();

  // The policy's form-action rule also covers the redirect that follows a form post. Sign-out is a
  // form post, so it must answer with an address on the same site: a relative one, not one built
  // from what the server believes its own host name is.
  const signOut = await request.post('/api/auth/sign-out', { maxRedirects: 0 });
  expect(signOut.status()).toBe(303);
  expect(signOut.headers()['location']).toBe('/login?signed_out=1');
});

test('the app runs under its policy without a single blocked resource, and injected script does not run', async ({ page }) => {
  const blocked: string[] = [];
  page.on('console', (message) => {
    if (/content security policy|refused to (load|execute|apply|connect|frame)/i.test(message.text())) blocked.push(message.text());
  });
  page.on('pageerror', (error) => blocked.push(`page error: ${error.message}`));

  const owner = await seedFreshOwner('headers');
  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(owner.email);
  await page.getByLabel('Password').fill(owner.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.waitForLoadState('networkidle');

  // A handful of screens with different moving parts: tables, forms, charts, client-side navigation.
  for (const path of ['/students', '/fees', '/attendance', '/account', '/users']) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    await expect(page.locator('main')).toBeVisible();
  }
  expect(blocked).toEqual([]);

  // What a stored-script attack would try: markup with its own script, written into the page.
  await page.evaluate(() => {
    const holder = document.createElement('div');
    holder.innerHTML = '<img src="/does-not-exist.png" onerror="window.__injected = true">';
    document.body.appendChild(holder);
  });
  await expect.poll(() => blocked.some((line) => /content security policy/i.test(line)), { timeout: 10_000 }).toBe(true);
  expect(await page.evaluate(() => (window as unknown as { __injected?: boolean }).__injected)).toBeUndefined();
});
