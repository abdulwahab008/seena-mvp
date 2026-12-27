import { test, expect } from '@playwright/test';
import { pageReady } from './support/ready';
import { seedSchoolOwner } from './support/school-owner-seed';

test.describe('FR-M01: Unified Outbound Message Outbox End-to-End Flow', () => {
  test('Principal / Owner can view outbox, compose a message, claim batch, and inspect attempts', async ({ page }) => {
    // 1. Sign in as Owner
    const owner = await seedSchoolOwner('comm-outbox');
    await page.goto('/login');
    await pageReady(page);
    await page.getByLabel('Email').fill(owner.email);
    await page.getByLabel('Password').fill(owner.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/dashboard/);

    // Connect a synthetic SMS provider. The reserved .invalid domain cannot deliver a real message.
    await page.goto('/communication/sms-gateway');
    await page.getByLabel('Send URL').fill('https://sms.invalid/send');
    await page.getByLabel('Sender name (mask)').fill('TEST');
    await page.getByLabel('API key', { exact: true }).fill('local-only');
    await page.getByRole('button', { name: 'Save SMS settings' }).click();
    await expect(page.getByText('connected')).toBeVisible();

    // 2. Navigate to Message Outbox
    await page.goto('/communication/outbox');
    await pageReady(page);

    // 3. Verify Page Header and Metrics
    await expect(page.locator('h1')).toContainText('Message Outbox');
    await expect(page.getByText('Queued', { exact: true })).toBeVisible();
    await expect(page.getByText('Delivered', { exact: true })).toBeVisible();

    // 4. Compose a new outbound notification
    await page.getByRole('button', { name: 'New Message' }).click();
    await expect(page.getByRole('dialog').getByText('New message', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Recipient phone')).toHaveValue('');
    const channel = page.getByLabel('Channel', { exact: true });
    await expect(channel.locator('option[value=whatsapp], option[value=push]')).toHaveCount(0);
    if (await channel.locator('option[value=email]').count()) {
      await channel.selectOption('email');
      await expect(page.getByLabel('Recipient email')).toHaveAttribute('type', 'email');
      await page.getByLabel('Recipient email').fill('school@example.test');
      await channel.selectOption('sms');
      await expect(page.getByLabel('Recipient phone')).toHaveValue('');
    }

    const uniquePhone = `+92300${Math.floor(1000000 + Math.random() * 9000000)}`;
    const testBody = `Notice: Annual sports meet timings updated for tomorrow. Ref: ${Date.now()}`;

    await page.getByPlaceholder('+923001234567').fill(uniquePhone);
    await page.getByPlaceholder('Enter message body or notification text...').fill(testBody);
    await page.getByRole('button', { name: 'Queue Message' }).click();

    // 5. Verify the newly queued message appears in the outbox table
    await expect(page.getByText(uniquePhone)).toBeVisible({ timeout: 10000 });
    await expect(page.getByText(testBody)).toBeVisible();

    // 6. "Send queued messages now" runs the real worker and says what happened
    const dispatchBtn = page.getByRole('button', { name: /Send queued messages now/i });
    await expect(dispatchBtn).toBeVisible();
    await dispatchBtn.click();
    await expect(page.getByTestId('outbox-dispatch-note')).toBeVisible({ timeout: 20000 });

    // 7. Inspect the message details
    const inspectBtn = page.locator('tr', { hasText: uniquePhone }).getByRole('button', { name: 'Inspect' });
    await expect(inspectBtn).toBeVisible();
    await inspectBtn.click();

    // 8. Verify the inspection modal displays the message details and recipient
    await expect(page.getByText('Message Outbox Details')).toBeVisible();
    await expect(page.getByText(/Dispatch Attempts \(\d+\)/)).toBeVisible();
  });
});
