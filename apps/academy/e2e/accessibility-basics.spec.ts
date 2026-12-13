import { test, expect } from '@playwright/test';
import { pageReady } from './support/ready';
import { seedFreshOwner } from './fixtures/fresh-owner';

// Screens anyone can use (docs/architecture.md): the parts that only show in a real browser.
// The source-level rules (names on fields, header scope, a title on every page) are checked in
// components/accessibility.test.ts.

test('the sign-in page has one main heading, its own tab title, and fields a screen reader can name', async ({ page }) => {
  await page.goto('/login');
  await expect(page).toHaveTitle('Sign in · Classora');
  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.locator('h1')).toHaveText(/Sign in/);
  await expect(page.locator('main')).toHaveCount(1);
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByLabel('Password')).toBeVisible();
});

test('the keyboard reaches a skip link first, and it jumps past the menu to the page', async ({ page }) => {
  const owner = await seedFreshOwner('a11y');
  await page.goto('/login');
  await pageReady(page);
  await page.getByLabel('Email').fill(owner.email);
  await page.getByLabel('Password').fill(owner.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page).toHaveTitle('Dashboard · Classora');

  await page.goto('/students');
  await expect(page).toHaveTitle('Students · Classora');
  const skip = page.getByTestId('skip-link');
  // Out of sight until the keyboard lands on it.
  await expect(skip).not.toBeInViewport();
  await page.keyboard.press('Tab');
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press('Enter');
  await expect(page.locator('main#main-content')).toBeFocused();

  // Every header cell on the page says whether it heads a column or a row.
  expect(await page.locator('th:not([scope])').count()).toBe(0);
});

test('on a touch screen the things you tap are at least 44 px tall', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await page.goto('/login');
  const coarse = await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches);
  expect(coarse, 'the browser reports a touch screen').toBe(true);
  for (const control of [page.getByLabel('Email'), page.getByLabel('Password'), page.getByRole('button', { name: 'Sign in' })]) {
    const box = await control.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await context.close();
});
