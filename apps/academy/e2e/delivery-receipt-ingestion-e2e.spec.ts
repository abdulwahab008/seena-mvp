import { test, expect } from '@playwright/test';
import { seedSchoolOwner } from './support/school-owner-seed';
import { seedFreshOwner } from './fixtures/fresh-owner';
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';

const db = () => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321', process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const hmac = (key: string, body: string) => crypto.createHmac('sha256', key).update(body, 'utf8').digest('hex');

// One message of a school, sent and waiting for its receipt under the given provider reference.
async function seedSentMessage(tenantId: string, providerRef: string, phone: string): Promise<string> {
  const admin = db();
  const { data: campus } = await admin.from('campus').select('id').eq('tenant_id', tenantId).limit(1).single();
  const batch = await admin.from('message_batch').insert({ tenant_id: tenantId, campus_id: campus!.id, title: 'Receipt key test', channel: 'sms' }).select('id').single();
  if (batch.error) throw new Error(`batch: ${batch.error.message}`);
  const message = await admin
    .from('message')
    .insert({ tenant_id: tenantId, campus_id: campus!.id, batch_id: batch.data.id, recipient_phone: phone, channel: 'sms', body: 'Hello', status: 'sending' })
    .select('id')
    .single();
  if (message.error) throw new Error(`message: ${message.error.message}`);
  const attempt = await admin
    .from('message_attempt')
    .insert({ message_id: message.data.id, attempt_number: 1, provider_ref: providerRef, status: 'submitted', dispatched_at: new Date().toISOString(), channel: 'sms' })
    .select('id')
    .single();
  if (attempt.error) throw new Error(`attempt: ${attempt.error.message}`);
  return attempt.data.id as string;
}

const attemptStatus = async (id: string) => (await db().from('message_attempt').select('status').eq('id', id).single()).data?.status;

test.describe('FR-M09: Delivery Receipt Ingestion & Monotonic State Machine', () => {
  const WEBHOOK_SECRET = process.env.COMM_WEBHOOK_SECRET!;

  test('AC 2: Webhook endpoint rejects missing or invalid HMAC signature with HTTP 401', async ({ request }) => {
    // 1. Missing signature
    const resNoSig = await request.post('/api/webhooks/comm/sms', {
      data: { provider_ref: 'TEST-SIG-1', status: 'delivered' },
    });
    expect(resNoSig.status()).toBe(401);

    // 2. Tampered / invalid signature
    const resBadSig = await request.post('/api/webhooks/comm/sms', {
      data: { provider_ref: 'TEST-SIG-2', status: 'delivered' },
      headers: {
        'x-comm-signature': 'invalid-tampered-hmac-signature-hex',
      },
    });
    expect(resBadSig.status()).toBe(401);

    // 3. Valid signature
    const payload = JSON.stringify({ provider_ref: 'WEBHOOK-VALID-REF-99', status: 'delivered' });
    const validHmac = crypto.createHmac('sha256', WEBHOOK_SECRET).update(payload, 'utf8').digest('hex');

    const resValidSig = await request.post('/api/webhooks/comm/sms', {
      data: Buffer.from(payload, 'utf8'),
      headers: {
        'content-type': 'application/json',
        'x-comm-signature': validHmac,
      },
    });
    expect(resValidSig.status()).toBe(200);
    const json = await resValidSig.json();
    expect(json.ok).toBe(true);
  });

  // Audit API-12. Every school's SMS company signed its receipts with one key, and the school was
  // named in the address, outside what the signature covers: whoever held the key could report
  // "delivered" or "failed" for any school's messages. Each school now makes a key of its own.
  test("a school's own receipt key reaches that school's messages and no other school's", async ({ page, request }) => {
    test.setTimeout(120000);
    const mine = await seedFreshOwner('rcptkey-a');
    const other = await seedFreshOwner('rcptkey-b');
    const shared = `REF-SHARED-${crypto.randomUUID().slice(0, 8)}`;
    const onlyOther = `REF-OTHER-${crypto.randomUUID().slice(0, 8)}`;
    const second = `REF-SECOND-${crypto.randomUUID().slice(0, 8)}`;
    const myAttempt = await seedSentMessage(mine.tenantId, shared, '+923001110001');
    const mySecond = await seedSentMessage(mine.tenantId, second, '+923001110004');
    // The other school's message is the newer one under the same reference: it used to be the one that moved.
    const otherShared = await seedSentMessage(other.tenantId, shared, '+923001110002');
    const otherOnly = await seedSentMessage(other.tenantId, onlyOther, '+923001110003');

    await page.goto('/login');
    await page.waitForLoadState('networkidle');
    await page.getByLabel('Email').fill(mine.email);
    await page.getByLabel('Password').fill(mine.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    await page.goto('/communication/sms-gateway');
    const card = page.getByTestId('receipt-key-card');
    await expect(card.getByTestId('receipt-key-state')).toContainText('No key yet');
    // A key needs a saved gateway.
    await card.getByRole('button', { name: 'Make a receipt key' }).click();
    await expect(page.getByText('Save the SMS settings first.')).toBeVisible();

    await page.getByLabel('Send URL').fill('https://api.example-sms.pk/send');
    await page.getByLabel('Sender name (mask)').fill('SEENA');
    await page.getByLabel('API key', { exact: true }).fill('super-secret-key');
    await page.getByRole('button', { name: 'Save SMS settings' }).click();
    await expect(page.getByText('connected')).toBeVisible();

    await card.getByRole('button', { name: 'Make a receipt key' }).click();
    const key = (await card.getByTestId('receipt-key').textContent())!.trim();
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    const address = new URL((await card.getByTestId('receipt-address').textContent())!.trim());
    expect(address.pathname).toBe('/api/webhooks/comm/sms');
    expect(address.searchParams.get('tenant_id')).toBe(mine.tenantId);
    const mineUrl = `/api/webhooks/comm/sms?tenant_id=${mine.tenantId}`;
    const otherUrl = `/api/webhooks/comm/sms?tenant_id=${other.tenantId}`;

    // The key is shown once: after a reload the page says only that one exists.
    await page.reload();
    await expect(card.getByTestId('receipt-key-state')).toContainText('A key was made on');
    expect(await page.content()).not.toContain(key);

    const failed = JSON.stringify({ message_id: shared, status: 'failed' });
    const json = { 'content-type': 'application/json' };

    // Unsigned, or signed with something else: refused, and nothing moves.
    expect((await request.post(mineUrl, { data: failed, headers: json })).status()).toBe(401);
    expect((await request.post(mineUrl, { data: failed, headers: { ...json, 'x-comm-signature': hmac('f'.repeat(64), failed) } })).status()).toBe(401);
    // My key cannot speak for another school: named in the address, it is that school's key that is tried.
    expect((await request.post(otherUrl, { data: failed, headers: { ...json, 'x-comm-signature': hmac(key, failed) } })).status()).toBe(401);
    expect((await request.post(otherUrl, { data: failed, headers: { ...json, 'x-receipt-key': key } })).status()).toBe(401);
    expect(await attemptStatus(myAttempt)).toBe('submitted');
    expect(await attemptStatus(otherShared)).toBe('submitted');

    // Signed with my key, for my school: my message moves, the other school's does not.
    const ok = await request.post(mineUrl, { data: failed, headers: { ...json, 'x-comm-signature': hmac(key, failed) } });
    expect(ok.status()).toBe(200);
    expect((await ok.json()).result).toMatchObject({ action: 'advanced' });
    expect(await attemptStatus(myAttempt)).toBe('failed');
    expect(await attemptStatus(otherShared)).toBe('submitted');

    // A reference only the other school has: for my key it matches nothing.
    const stray = JSON.stringify({ message_id: onlyOther, status: 'failed' });
    const strayRes = await request.post(mineUrl, { data: stray, headers: { ...json, 'x-comm-signature': hmac(key, stray) } });
    expect(strayRes.status()).toBe(200);
    expect((await strayRes.json()).result).toMatchObject({ action: 'dead_letter' });
    expect(await attemptStatus(otherOnly)).toBe('submitted');
    expect((await db().from('dead_letter_receipt').select('id', { count: 'exact', head: true }).eq('tenant_id', other.tenantId)).count).toBe(0);

    // A company that cannot sign sends the key itself in a header, and the receipt as a form.
    // "msgid" and "DELIVRD" are the words SMS networks themselves use.
    const formHeaders = { 'content-type': 'application/x-www-form-urlencoded', 'x-receipt-key': key };
    const noRef = await request.post(mineUrl, { data: 'status=DELIVRD&to=923001110004', headers: formHeaders });
    expect(noRef.status()).toBe(400); // it does not say which message: refused with a reason, not guessed at
    const formOk = await request.post(mineUrl, { data: `msgid=${second}&status=DELIVRD&to=923001110004`, headers: formHeaders });
    expect(formOk.status()).toBe(200);
    expect(await attemptStatus(mySecond)).toBe('delivered');

    // The platform's key names no school. With a school in the address it used to write a stray
    // receipt into that school's list; now the address is ignored and the receipt is dropped.
    const platform = JSON.stringify({ provider_ref: `REF-NOWHERE-${crypto.randomUUID().slice(0, 8)}`, status: 'delivered' });
    const before = (await db().from('dead_letter_receipt').select('id', { count: 'exact', head: true }).eq('tenant_id', mine.tenantId)).count;
    const platformRes = await request.post(mineUrl, { data: platform, headers: { ...json, 'x-comm-signature': hmac(process.env.COMM_WEBHOOK_SECRET!, platform) } });
    expect(platformRes.status()).toBe(200);
    expect((await platformRes.json()).result).toMatchObject({ action: 'unmatched' });
    expect((await db().from('dead_letter_receipt').select('id', { count: 'exact', head: true }).eq('tenant_id', mine.tenantId)).count).toBe(before);

    // Replacing the key: the old one stops working at once.
    await card.getByRole('button', { name: 'Replace key' }).click();
    await expect(page.getByText('The old key stops working at once.')).toBeVisible();
    await page.getByTestId('confirm-action').click();
    await expect(card.getByTestId('receipt-key')).toBeVisible();
    const newKey = (await card.getByTestId('receipt-key').textContent())!.trim();
    expect(newKey).not.toBe(key);
    const again = JSON.stringify({ message_id: shared, status: 'delivered' });
    expect((await request.post(mineUrl, { data: again, headers: { ...json, 'x-comm-signature': hmac(key, again) } })).status()).toBe(401);
    expect((await request.post(mineUrl, { data: again, headers: { ...json, 'x-comm-signature': hmac(newKey, again) } })).status()).toBe(200);
  });

  // Audit API-12. Meta checks a webhook address before it uses it, and signs every notice with the
  // app secret. The route had neither: no answer to the check, and one shared key for the notices.
  test('WhatsApp: the address check is answered, and a signed notice from Meta moves each message it reports on', async ({ request }) => {
    test.setTimeout(60000);
    const school = await seedFreshOwner('wa-rcpt');
    const first = `wamid.${crypto.randomUUID().replace(/-/g, '')}`;
    const second = `wamid.${crypto.randomUUID().replace(/-/g, '')}`;
    const a1 = await seedSentMessage(school.tenantId, first, '+923001110011');
    const a2 = await seedSentMessage(school.tenantId, second, '+923001110012');

    const token = process.env.WHATSAPP_VERIFY_TOKEN!;
    const check = await request.get(`/api/webhooks/comm/whatsapp?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(token)}&hub.challenge=1158201444`);
    expect(check.status()).toBe(200);
    expect(await check.text()).toBe('1158201444');
    expect((await request.get('/api/webhooks/comm/whatsapp?hub.mode=subscribe&hub.verify_token=not-the-token&hub.challenge=1')).status()).toBe(403);
    expect((await request.get('/api/webhooks/comm/whatsapp')).status()).toBe(403);

    const notice = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ id: '1', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', statuses: [
        { id: first, status: 'delivered', timestamp: '1700000000', recipient_id: '923001110011' },
        { id: second, status: 'failed', timestamp: '1700000001', recipient_id: '923001110012', errors: [{ code: 131026, title: 'Message undeliverable' }] },
      ] } }] }],
    });
    const json = { 'content-type': 'application/json' };
    expect((await request.post('/api/webhooks/comm/whatsapp', { data: notice, headers: json })).status()).toBe(401);
    expect((await request.post('/api/webhooks/comm/whatsapp', { data: notice, headers: { ...json, 'x-hub-signature-256': `sha256=${hmac('f'.repeat(40), notice)}` } })).status()).toBe(401);
    expect(await attemptStatus(a1)).toBe('submitted');

    const signed = await request.post('/api/webhooks/comm/whatsapp', { data: notice, headers: { ...json, 'x-hub-signature-256': `sha256=${hmac(process.env.WHATSAPP_APP_SECRET!, notice)}` } });
    expect(signed.status()).toBe(200);
    expect(await signed.json()).toMatchObject({ ok: true, applied: 2 });
    expect(await attemptStatus(a1)).toBe('delivered');
    expect(await attemptStatus(a2)).toBe('failed');

    // A notice with no status in it (an incoming message) is accepted and nothing is done.
    const incoming = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ value: { messages: [{ id: 'wamid.IN', from: '923001110011', text: { body: 'hello' } }] } }] }] });
    const quiet = await request.post('/api/webhooks/comm/whatsapp', { data: incoming, headers: { ...json, 'x-hub-signature-256': `sha256=${hmac(process.env.WHATSAPP_APP_SECRET!, incoming)}` } });
    expect(quiet.status()).toBe(200);
    expect(await quiet.json()).toMatchObject({ ok: true, applied: 0 });
  });

  test('Principal / Owner manages delivery receipts, monitors stats, tests dead-letter and stale sweeper', async ({
    page,
  }) => {
    // 1. Sign in as Owner
    const owner = await seedSchoolOwner('delivery-receipt');
    await page.goto('/login');
    await page.waitForLoadState('networkidle');
    await page.getByLabel('Email').fill(owner.email);
    await page.getByLabel('Password').fill(owner.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/dashboard/);

    // 2. Navigate to Delivery Receipts desk
    await page.goto('/communication/receipts');
    await page.waitForLoadState('networkidle');

    // 3. Verify page title and KPI cards
    await expect(page.locator('h1')).toContainText('Delivery Receipt Ingestion & Analytics');
    await expect(page.getByText('Overall Delivery Rate')).toBeVisible();
    await expect(page.getByText('Total Dispatched')).toBeVisible();
    await expect(page.getByText('Expired (Unreached)')).toBeVisible();
    await expect(page.getByText('Dead-Letter Count')).toBeVisible();

    // 4. Test AC 3: Ingest unmatched provider ref to populate Dead-Letter Queue
    const deadLetterRef = `UNMATCHED-DLR-${Date.now()}`;
    await page.getByPlaceholder('e.g. PROV-REF-1234').fill(deadLetterRef);
    await page.getByRole('button', { name: 'Apply Receipt' }).click();

    // Expect success notice
    await expect(page.getByText(/Receipt processed/i)).toBeVisible({ timeout: 10000 });

    // Open Dead-Letter Queue tab and verify record exists
    await page.getByRole('button', { name: /Not delivered/i }).click();
    await expect(page.getByRole('cell', { name: deadLetterRef, exact: true })).toBeVisible();
    await expect(page.getByText('attempt_not_found').first()).toBeVisible();

    // 5. Test AC 4: Trigger Stale Sweeper
    await page.getByRole('button', { name: 'Mark messages stuck for 24 hours as failed' }).click();
    await expect(page.getByText(/Stale sweeper completed/i)).toBeVisible({ timeout: 10000 });

    // 6. Verify Recent Receipts Log tab
    await page.getByRole('button', { name: /Recent Receipts Log/i }).click();
    await expect(page.getByRole('main').getByText(/Recent Receipts Log/i)).toBeVisible();
  });
});
