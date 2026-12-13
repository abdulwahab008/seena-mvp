import { test, expect } from '@playwright/test';
import { pageReady } from './support/ready';
import { seedSchoolOwner } from './support/school-owner-seed';

test.describe('FR-M14: Campus Events Calendar', () => {
  test('Principal manages events, creates campus override (AC 2), tests .ics feed token & 401 revocation (AC 3), and views portal calendar', async ({
    page,
    request,
  }) => {
    // 1. Sign in as Owner / Principal
    const owner = await seedSchoolOwner('campus-events');
    // The owner previews the guardian .ics feed against the school's first guardian.
    const { error: guardianError } = await owner.admin
      .from('guardian')
      .insert({ tenant_id: owner.tenantId, name_en: 'Calendar Parent', phone_e164: '+923001230014' });
    if (guardianError) throw guardianError;
    await page.goto('/login');
    await pageReady(page);
    await page.getByLabel('Email').fill(owner.email);
    await page.getByLabel('Password').fill(owner.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/dashboard/);

    // 2. Navigate to Campus Events Calendar Desk
    await page.goto('/communication/calendar');
    await pageReady(page);
    await expect(page.locator('h1')).toContainText('Campus Events & Calendar');

    // 3. Create a new event
    const createBtn = page.locator('#btn-create-event');
    await expect(createBtn).toBeVisible();
    await createBtn.click();

    const timestamp = Date.now();
    const eventTitle = `Centralized Sports Festival ${timestamp}`;
    await page.locator('#event-title').fill(eventTitle);
    await page.locator('#event-type').selectOption('sports');

    // An event is all-day unless the box is cleared, and an all-day event takes dates only.
    const dayPk = (offset: number) => new Date(Date.now() + offset * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });
    await expect(page.locator('#event-all-day')).toBeChecked();
    await page.locator('#event-starts-at').fill(dayPk(1));
    await page.locator('#event-ends-at').fill(dayPk(2));
    await page.locator('#event-desc').fill('Inter-campus sports competition.');

    await page.locator('#btn-save-event').click();
    await expect(page.getByText(/saved successfully/i)).toBeVisible({ timeout: 8000 });

    // 4. Verify event in table (tenant-wide event resolves across all campuses)
    const eventRow = page.locator('tr', { hasText: eventTitle }).first();
    await expect(eventRow).toBeVisible();
    await expect(eventRow.getByText('sports', { exact: true })).toBeVisible();

    // 5. Test AC 2: Campus Override
    const overrideBtn = eventRow.getByRole('button', { name: 'Override' });
    await expect(overrideBtn).toBeVisible();
    await overrideBtn.click();

    await expect(page.getByText(/Override Event for Campus/i)).toBeVisible();
    await page.locator('#override-title').fill(`Overridden ${eventTitle}`);
    await page.locator('#override-reason').fill('Weather delay override');
    await page.locator('#btn-save-override').click();

    await expect(page.getByText(/Campus override saved/i)).toBeVisible({ timeout: 8000 });

    // Audit CAL-01: a timed event is saved in school (Pakistan) time and shown at the time that was
    // typed. It used to be saved as UTC, so 09:30 came back as 14:30.
    const { data: allDay } = await owner.admin.from('campus_event').select('starts_at, ends_at, is_all_day').eq('title', eventTitle).single();
    expect(allDay!.is_all_day).toBe(true);
    expect(new Date(allDay!.starts_at).toISOString()).toBe(new Date(`${dayPk(1)}T00:00:00+05:00`).toISOString());
    expect(new Date(allDay!.ends_at).toISOString()).toBe(new Date(`${dayPk(2)}T00:00:00+05:00`).toISOString());

    await createBtn.click();
    const timedTitle = `Parents Meeting ${timestamp}`;
    await page.locator('#event-title').fill(timedTitle);
    await page.locator('#event-type').selectOption('ptm');
    await page.getByText('All day', { exact: true }).click();
    await expect(page.locator('#event-all-day')).not.toBeChecked();
    await page.locator('#event-starts-at').fill(`${dayPk(3)}T09:30`);
    await page.locator('#event-ends-at').fill(`${dayPk(3)}T11:00`);
    await page.locator('#btn-save-event').click();
    await expect(page.getByText(`Event "${timedTitle}" saved successfully`)).toBeVisible({ timeout: 8000 });

    const timedRow = page.locator('tr', { hasText: timedTitle }).first();
    await expect(timedRow).toContainText('09:30');
    const { data: timed } = await owner.admin.from('campus_event').select('starts_at, ends_at, is_all_day').eq('title', timedTitle).single();
    expect(timed!.is_all_day).toBe(false);
    // 09:30 in Pakistan is 04:30 UTC.
    expect(new Date(timed!.starts_at).toISOString()).toBe(`${dayPk(3)}T04:30:00.000Z`);
    expect(new Date(timed!.ends_at).toISOString()).toBe(`${dayPk(3)}T06:00:00.000Z`);

    // The change form opens on the time the list shows, and a new time is saved the same way.
    await timedRow.getByRole('button', { name: 'Override' }).click();
    await expect(page.locator('#override-starts')).toHaveValue(`${dayPk(3)}T09:30`);
    await expect(page.locator('#override-ends')).toHaveValue(`${dayPk(3)}T11:00`);
    await page.locator('#override-starts').fill(`${dayPk(3)}T10:15`);
    await page.locator('#override-ends').fill(`${dayPk(3)}T11:45`);
    await page.locator('#override-reason').fill('Hall is booked until ten');
    await page.locator('#btn-save-override').click();
    await expect(page.getByText(`Campus override saved for "${timedTitle}"`)).toBeVisible({ timeout: 8000 });
    await expect(page.locator('tr', { hasText: timedTitle }).first()).toContainText('10:15');
    const { data: moved } = await owner.admin.from('campus_event_override').select('starts_at, event:campus_event!inner(title)').eq('event.title', timedTitle).single();
    expect(new Date(moved!.starts_at!).toISOString()).toBe(`${dayPk(3)}T05:15:00.000Z`);

    // 6. Test AC 3: iCal Feed Token and 401 upon Revocation
    const feedBtn = page.locator('#btn-calendar-feed');
    await expect(feedBtn).toBeVisible();
    await feedBtn.click();

    const icsModal = page.locator('#ics-feed-modal');
    await expect(icsModal).toBeVisible();
    await expect(icsModal.getByText('Guardian iCalendar Feed (.ics)')).toBeVisible();

    const urlInput = page.locator('#ics-url-input');
    await expect(urlInput).toBeVisible({ timeout: 6000 });
    const feedUrl = await urlInput.inputValue();
    expect(feedUrl).toContain('/api/calendar/feed/');

    // Test feed endpoint returns valid iCalendar (200 OK)
    const feedResponse = await request.get(feedUrl);
    expect(feedResponse.status()).toBe(200);
    const icsText = await feedResponse.text();
    expect(icsText).toContain('BEGIN:VCALENDAR');
    expect(icsText).toContain('VERSION:2.0');

    // Revoke the token
    const revokeBtn = page.locator('#btn-revoke-feed');
    await expect(revokeBtn).toBeVisible();
    await revokeBtn.click();

    await expect(page.getByText(/Token revoked/i)).toBeVisible({ timeout: 6000 });

    // Test that the revoked URL now returns 401 Unauthorized (AC 3)
    const revokedResponse = await request.get(feedUrl);
    expect(revokedResponse.status()).toBe(401);

    // Close iCal modal
    await icsModal.getByRole('button', { name: 'Close' }).click();
    await expect(icsModal).toBeHidden();

    // 7. The Parent Portal calendar is for guardians (the guardian view is covered by
    //    portal-access-guard.spec.ts): a staff session that opens it is sent home.
    await page.goto('/portal/calendar');
    await expect(page).toHaveURL(/\/dashboard$/);
  });
});
