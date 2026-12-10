import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { seedSchoolOwner } from './support/school-owner-seed';
import { pkNow } from './support/pk-time';

// Audit fixes COMM-03 and COMM-02: opt-outs and quiet hours are applied when messages are
// actually sent, the Outbox says why a message did not go, and the outbox is not open to
// every member of staff.

const SECRET = process.env.EXPORT_WORKER_SECRET!;
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const hhmm = (d: Date) => `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:00`;

test('the sender skips an opted-out parent, holds a reminder during quiet hours, and the Outbox says so', async ({ page, request }) => {
  test.setTimeout(120000);
  const owner = await seedSchoolOwner('msg-rules');
  const db = owner.admin;

  // Quiet hours are running now: from an hour ago to an hour ahead, Pakistan time. The owner
  // sets them, as on the Scheduled Sends screen (the table checks the role of whoever writes it).
  const now = pkNow();
  const ownerClient = createClient(SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  expect((await ownerClient.auth.signInWithPassword({ email: owner.email, password: owner.password })).error).toBeNull();
  const policy = await ownerClient.from('tenant_comm_policy').upsert(
    { tenant_id: owner.tenantId, quiet_start: hhmm(new Date(now.getTime() - 3600_000)), quiet_end: hhmm(new Date(now.getTime() + 3600_000)), timezone: 'Asia/Karachi' },
    { onConflict: 'tenant_id' },
  );
  expect(policy.error).toBeNull();
  // The parent replied STOP; the gateway writes the number without the plus sign.
  expect((await db.from('comm_opt_out').insert({ tenant_id: owner.tenantId, recipient_phone: '923001112233', channel: 'sms', reason: 'Inbound keyword: STOP', source: 'inbound_stop_keyword' })).error).toBeNull();

  const base = { tenant_id: owner.tenantId, campus_id: owner.campusId, channel: 'sms' };
  const queued = await db
    .from('message')
    .insert([
      { ...base, recipient_phone: '+923001112233', body: 'Results are out for Class 5', idempotency_key: 'rules-optout', message_class: 'default' },
      { ...base, recipient_phone: '+923001112233', body: 'Your child was absent today', idempotency_key: 'rules-absence', message_class: 'transactional' },
      { ...base, recipient_phone: '+923009998877', body: 'Homework is missing', idempotency_key: 'rules-reminder', message_class: 'reminder' },
    ])
    .select('id');
  expect(queued.error).toBeNull();

  const run = await request.post('/api/internal/messages', { headers: { 'x-worker-secret': SECRET } });
  expect(run.status()).toBe(200);

  const after = async (key: string) => (await db.from('message').select('status, scheduled_at, metadata').eq('tenant_id', owner.tenantId).eq('idempotency_key', key).single()).data!;
  const optedOut = await after('rules-optout');
  expect(optedOut.status).toBe('cancelled');
  expect((optedOut.metadata as Record<string, unknown>).skip_reason).toBe('opted_out');
  const reminder = await after('rules-reminder');
  expect(reminder.status).toBe('queued');
  expect(new Date(reminder.scheduled_at).getTime()).toBeGreaterThan(Date.now() + 30 * 60_000);
  // The absence alert was handed to the sender; this school has no SMS gateway, so that is as far as it gets.
  const absence = await after('rules-absence');
  expect(['failed', 'sending', 'delivered']).toContain(absence.status);

  await page.goto('/login');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(owner.email);
  await page.getByLabel('Password').fill(owner.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto('/communication/outbox');
  await expect(page.getByText('Not sent: this recipient opted out')).toBeVisible();
  await expect(page.getByText(/Held for quiet hours until/)).toBeVisible();
});

test('a class teacher cannot read the outbox or queue an SMS; the receptionist can', async () => {
  const owner = await seedSchoolOwner('msg-acl');
  const db = owner.admin;
  expect(
    (await db.from('message').insert({ tenant_id: owner.tenantId, campus_id: owner.campusId, channel: 'sms', recipient_phone: '+923009998877', body: 'Activate here: https://school.test/guardian/activate/token', message_class: 'transactional' })).error,
  ).toBeNull();

  const signIn = async (role: string) => {
    const email = `${role}-${randomUUID().slice(0, 8)}@msg-acl-e2e.test`;
    const { data: created, error } = await db.auth.admin.createUser({ email, password: owner.password, email_confirm: true });
    if (error || !created.user) throw error ?? new Error('user creation failed');
    expect((await db.from('app_user').insert({ user_id: created.user.id, tenant_id: owner.tenantId, app_role: role, full_name: `E2E ${role}` })).error).toBeNull();
    expect((await db.from('user_campus').insert({ user_id: created.user.id, tenant_id: owner.tenantId, campus_id: owner.campusId })).error).toBeNull();
    const client = createClient(SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    expect((await client.auth.signInWithPassword({ email, password: owner.password })).error).toBeNull();
    return client;
  };
  const sms = { tenant_id: owner.tenantId, campus_id: owner.campusId, channel: 'sms', recipient_phone: '+923331234567', body: 'Sent from the school number' };

  const teacher = await signIn('class_teacher');
  const seenByTeacher = await teacher.from('message').select('id, body, recipient_phone');
  expect(seenByTeacher.error).toBeNull();
  expect(seenByTeacher.data).toEqual([]);
  expect((await teacher.from('message').insert(sms)).error?.message).toMatch(/row-level security/);

  const receptionist = await signIn('receptionist');
  expect((await receptionist.from('message').select('id')).data).toHaveLength(1);
  expect((await receptionist.from('message').insert(sms)).error).toBeNull();
});
