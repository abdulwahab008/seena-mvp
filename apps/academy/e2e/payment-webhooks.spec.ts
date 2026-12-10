import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { createHmac, randomUUID } from 'node:crypto';

// FR-K21/K22: the webhook route is the only authentication a gateway callback
// has. Asserts the HMAC gate, exactly-once posting and the duplicate reply.

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const PW = 'e2e-test-password-123!';
const SECRET = process.env.PAY_SECRET_JAZZCASH!;

function must<T>(r: { data: T; error: { message: string } | null }, what: string): T {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
}

const sign = (body: string) => createHmac('sha256', SECRET).update(body, 'utf8').digest('hex');

async function seedIntent() {
  const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const runId = randomUUID().slice(0, 8);
  const email = `owner-${runId}@pay-webhook-e2e.test`;
  const { data: tenantId, error } = await db.rpc('provision_tenant', { p_slug: `pay-e2e-${runId}`, p_legal_name: `Pay E2E ${runId}`, p_owner_email: email });
  if (error) throw error;
  const tenant = tenantId as string;
  const { data: owner } = await db.auth.admin.createUser({ email, password: PW, email_confirm: true });
  await db.from('app_user').insert({ user_id: owner.user!.id, tenant_id: tenant, app_role: 'owner', full_name: 'Owner' });
  const { data: campus } = await db.from('campus').select('id').eq('tenant_id', tenant).single();
  await db.from('user_campus').insert({ user_id: owner.user!.id, tenant_id: tenant, campus_id: campus!.id });
  const { data: session } = await db.from('academic_session').select('id').eq('tenant_id', tenant).single();
  const { data: level } = await db.from('class_level').select('id').eq('tenant_id', tenant).eq('code', '1').single();

  const owner$ = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
  await owner$.auth.signInWithPassword({ email, password: PW });
  const { data: others } = await db.from('class_level').select('id').eq('tenant_id', tenant).neq('code', '1');
  for (const o of others ?? []) must(await owner$.rpc('set_class_level_active', { p_id: o.id, p_is_active: false }), 'deactivate level');
  const section = must(await owner$.rpc('create_section', { p_campus_id: campus!.id, p_session_id: session!.id, p_class_level_id: level!.id, p_name: 'A', p_capacity: 20 }), 'create_section');
  must(await owner$.rpc('seed_default_fee_heads', { p_tenant_id: tenant }), 'seed_fee_heads');
  const { data: head } = await db.from('fee_head').select('id').eq('tenant_id', tenant).eq('code', 'TUITION').single();
  const structure = must(await owner$.rpc('create_draft_structure', { p_campus_id: campus!.id, p_session_id: session!.id }), 'draft');
  must(await owner$.rpc('add_structure_line', { p_structure_id: structure as string, p_class_id: level!.id, p_fee_head_id: head!.id, p_amount_paisa: 850000, p_frequency: 'monthly' }), 'line');
  must(await owner$.rpc('publish_fee_structure', { p_structure_id: structure as string }), 'publish');
  const student = must(await owner$.rpc('create_student', { p_campus_id: campus!.id, p_name_en: 'Webhook Kid', p_dob: '2015-01-01', p_gender: 'male' }), 'student');
  const enrol = must(await owner$.rpc('enrol_student', { p_section_id: section as string, p_student_id: student as string }), 'enrol');
  const period = `${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' }).slice(0, 7)}-15`;
  must(await owner$.rpc('generate_challans', { p_campus_id: campus!.id, p_session_id: session!.id, p_period: period, p_dry_run: false }), 'challans');
  const { data: challan } = await db.from('fee_challan').select('id').eq('enrolment_id', enrol as string).single();

  const merchant = `MC-${runId}`;
  await db.from('payment_gateway_config').insert({ tenant_id: tenant, gateway: 'jazzcash', merchant_id: merchant, secret_ref: 'PAY_SECRET_JAZZCASH' });
  const ref = `JA-${runId}`;
  await db.from('payment_intent').insert({
    tenant_id: tenant, campus_id: campus!.id, enrolment_id: enrol as string, challan_id: challan!.id,
    gateway: 'jazzcash', gateway_ref: ref, amount_paisa: 850000, expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
  });
  return { db, merchant, ref, challanId: challan!.id as string, enrolId: enrol as string };
}

test.describe('FR-K22: payment webhook route', () => {
  test('rejects a bad signature, posts once, and answers replays with "duplicate"', async ({ request }) => {
    test.setTimeout(60000);
    const { db, merchant, ref, challanId, enrolId } = await seedIntent();
    const txn = `T-${randomUUID().slice(0, 8)}`;
    const body = JSON.stringify({ merchant_id: merchant, gateway_txn_id: txn, gateway_ref: ref, status: 'success', amount_paisa: 850000 });

    const forged = await request.post('/api/webhooks/payments/jazzcash', { data: body, headers: { 'content-type': 'application/json', 'x-signature': sign(body + 'x') } });
    expect(forged.status()).toBe(401);
    const unsigned = await request.post('/api/webhooks/payments/jazzcash', { data: body, headers: { 'content-type': 'application/json' } });
    expect(unsigned.status()).toBe(401);
    const unknown = await request.post('/api/webhooks/payments/stripe', { data: body, headers: { 'x-signature': sign(body) } });
    expect(unknown.status()).toBe(404);

    const ok = await request.post('/api/webhooks/payments/jazzcash', { data: body, headers: { 'content-type': 'application/json', 'x-signature': sign(body) } });
    expect(ok.status()).toBe(200);
    expect(await ok.text()).toBe('ok');

    for (let i = 0; i < 3; i++) {
      const dup = await request.post('/api/webhooks/payments/jazzcash', { data: body, headers: { 'content-type': 'application/json', 'x-signature': sign(body) } });
      expect(dup.status()).toBe(200);
      expect(await dup.text()).toBe('duplicate');
    }

    const { count } = await db.from('fee_payment').select('id', { count: 'exact', head: true }).eq('enrolment_id', enrolId).eq('reference_no', txn);
    expect(count).toBe(1);
    const { data: challan } = await db.from('fee_challan').select('status').eq('id', challanId).single();
    expect(challan?.status).toBe('paid');
  });

  // Audit API-08. A correctly signed "paid" with no amount used to be answered 200 and marked done:
  // nothing was posted, nobody was told, and the gateway's corrected notice was then dropped as a
  // repeat because its transaction id was taken.
  test('a "paid" notice with no amount is refused, the accountant is alerted, and the corrected notice is accepted', async ({ request }) => {
    test.setTimeout(60000);
    const { db, merchant, ref, challanId, enrolId } = await seedIntent();
    const txn = `T-${randomUUID().slice(0, 8)}`;
    const post = (payload: Record<string, unknown>) => {
      const body = JSON.stringify(payload);
      return request.post('/api/webhooks/payments/jazzcash', { data: body, headers: { 'content-type': 'application/json', 'x-signature': sign(body) } });
    };

    const noAmount = await post({ merchant_id: merchant, gateway_txn_id: txn, gateway_ref: ref, status: 'success' });
    expect(noAmount.status()).toBe(422);
    expect((await noAmount.json()).error).toContain('amount_paisa');
    // The gateway tries again, still without the amount: refused again, and still one alert.
    expect((await post({ merchant_id: merchant, gateway_txn_id: txn, gateway_ref: ref, status: 'success' })).status()).toBe(422);

    const none = await db.from('fee_payment').select('id', { count: 'exact', head: true }).eq('enrolment_id', enrolId);
    expect(none.count).toBe(0);
    const { data: intent } = await db.from('payment_intent').select('id, tenant_id, status').eq('gateway_ref', ref).single();
    expect(intent?.status).toBe('initiated');
    const { data: alerts } = await db.from('payment_alert').select('kind, expected_paisa, received_paisa').eq('intent_id', intent!.id);
    expect(alerts).toEqual([{ kind: 'invalid_amount', expected_paisa: 850000, received_paisa: null }]);

    const corrected = await post({ merchant_id: merchant, gateway_txn_id: txn, gateway_ref: ref, status: 'success', amount_paisa: 850000 });
    expect(corrected.status()).toBe(200);
    expect(await corrected.text()).toBe('ok');
    const paid = await db.from('fee_payment').select('id', { count: 'exact', head: true }).eq('enrolment_id', enrolId).eq('reference_no', txn);
    expect(paid.count).toBe(1);
    const { data: challan } = await db.from('fee_challan').select('status').eq('id', challanId).single();
    expect(challan?.status).toBe('paid');
  });

  // Audit API-08. The once-only rule was "one event per gateway and transaction id" across every
  // school, so a second school whose gateway issued the same id lost its payment as a "repeat".
  test('two schools whose gateway issues the same transaction id are both paid', async ({ request }) => {
    test.setTimeout(90000);
    const first = await seedIntent();
    const second = await seedIntent();
    const txn = `T-SAME-${randomUUID().slice(0, 8)}`;
    for (const school of [first, second]) {
      const body = JSON.stringify({ merchant_id: school.merchant, gateway_txn_id: txn, gateway_ref: school.ref, status: 'success', amount_paisa: 850000 });
      const res = await request.post('/api/webhooks/payments/jazzcash', { data: body, headers: { 'content-type': 'application/json', 'x-signature': sign(body) } });
      expect(res.status()).toBe(200);
      expect(await res.text()).toBe('ok');
    }
    for (const school of [first, second]) {
      const { data: challan } = await school.db.from('fee_challan').select('status').eq('id', school.challanId).single();
      expect(challan?.status).toBe('paid');
    }
  });

  // Audit API-08. The owner types the NAME of the server variable that holds the signing key.
  test('the owner cannot name a server variable outside the PAY_SECRET_ prefix as the signing key', async () => {
    const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
    const runId = randomUUID().slice(0, 8);
    const email = `owner-${runId}@pay-prefix-e2e.test`;
    const tenant = must(await db.rpc('provision_tenant', { p_slug: `pay-prefix-${runId}`, p_legal_name: `Pay Prefix ${runId}`, p_owner_email: email }), 'provision') as string;
    const { data: owner } = await db.auth.admin.createUser({ email, password: PW, email_confirm: true });
    await db.from('app_user').insert({ user_id: owner.user!.id, tenant_id: tenant, app_role: 'owner', full_name: 'Owner' });
    const owner$ = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
    await owner$.auth.signInWithPassword({ email, password: PW });

    for (const name of ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'EXPORT_WORKER_SECRET']) {
      const refused = await owner$.rpc('upsert_payment_gateway_config', { p_gateway: 'jazzcash', p_merchant_id: `MC-${runId}`, p_secret_ref: name });
      expect(refused.error?.message, name).toContain('SECRET_REF_MUST_START_WITH_PAY_SECRET');
    }
    const saved = await owner$.rpc('upsert_payment_gateway_config', { p_gateway: 'jazzcash', p_merchant_id: `MC-${runId}`, p_secret_ref: 'PAY_SECRET_JAZZCASH' });
    expect(saved.error).toBeNull();
    // Even the server's own key cannot write another name into the table.
    const direct = await db.from('payment_gateway_config').update({ secret_ref: 'NEXT_PUBLIC_SUPABASE_URL' }).eq('tenant_id', tenant);
    expect(direct.error?.message).toContain('payment_gateway_config_secret_ref_prefix');
  });
});
