import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { HR_SEED_PASSWORD, seedHrTenant, signInAs } from './support/hr-seed';
import { deriveSigningSecret, signBody } from '../lib/biometric/signature';

// FR-D08: HR registers a device and maps a code; the agent's signed batch becomes attendance (retries add nothing),
// an unsigned call is refused, an unknown code waits in the unmatched queue, and a missing sign-out is an exception.

// A fresh serial for each run keeps the first test independent of earlier runs on the same database. (A serial
// is unique within one school only; the second test below is about two schools sharing one.)
const SERIAL = `ZK-E2E-${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

test('a signed batch becomes attendance, a retry changes nothing, and exceptions surface', async ({ page, request }) => {
  test.setTimeout(120000);
  const { db, tenantId, mkUser, owner } = await seedHrTenant('bio-e2e');
  const teacher = await mkUser('teacher', 'subject_teacher', { staff: {} });
  await signInAs(page, owner.email);
  await page.goto('/staff/biometric');

  await page.getByLabel('Device serial').fill(SERIAL);
  await page.getByTestId('register-device').click();
  const key = (await page.getByTestId('device-key').textContent())!.trim();
  expect(key).toMatch(/^[0-9a-f]{48}$/);

  await page.getByTestId('map-code-form').first().getByLabel('Code on device').fill('101');
  await page.getByTestId('map-code-form').first().getByLabel('Staff member').selectOption(teacher.staffId!);
  await page.getByTestId('map-code').first().click();
  await expect.poll(async () => (await db.from('staff_device_map').select('staff_id').eq('tenant_id', tenantId)).data?.length).toBe(1);

  const body = JSON.stringify({
    punches: [
      { code: '101', time: '2026-08-03T07:55:00+05:00', direction: 'in' },
      { code: '777', time: '2026-08-03T08:00:00+05:00', direction: 'in' },
    ],
  });
  const secret = deriveSigningSecret(key);

  const unsigned = await request.post('/api/webhooks/biometric', { data: body, headers: { 'content-type': 'application/json', 'x-device-serial': SERIAL, 'x-signature': 'sha256=' + '0'.repeat(64) } });
  expect(unsigned.status()).toBe(401);

  const headers = { 'content-type': 'application/json', 'x-device-serial': SERIAL, 'x-signature': signBody(secret, body) };
  const first = await request.post('/api/webhooks/biometric', { data: body, headers });
  expect(first.status()).toBe(200);
  expect((await first.json()).result).toMatchObject({ inserted: 1, unmatched: 1 });
  const retry = await request.post('/api/webhooks/biometric', { data: body, headers });
  expect((await retry.json()).result).toMatchObject({ inserted: 0, duplicates: 2 });

  const { data: rows } = await db.from('staff_attendance').select('status, anomaly, source').eq('staff_id', teacher.staffId!).eq('att_date', '2026-08-03');
  expect(rows).toEqual([{ status: 'present', anomaly: 'missing_out_punch', source: 'biometric' }]);

  // The exceptions list only shows the last 14 days, so move the day into range for the UI check.
  await db.from('staff_attendance').update({ att_date: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' }) }).eq('staff_id', teacher.staffId!);
  await page.goto('/staff/biometric');
  await expect(page.getByTestId('exception-row')).toContainText('No sign-out punch');
  await expect(page.getByTestId('unmatched-row')).toContainText('777');
});

// Audit HR-21. A serial number used to be unique across every school and the webhook looked the device up by
// serial alone: the second school to register a common serial was refused (and so learned that another school
// owns such a device). Now each school registers its own, and the webhook tells them apart by the signature.
test('two schools register devices with the same serial, and each device\'s punches reach its own school only', async ({ request }) => {
  test.setTimeout(120000);
  const serial = `ZK-SHARED-${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const schools = [];
  for (const label of ['bio-a', 'bio-b']) {
    const school = await seedHrTenant(label);
    const teacher = await school.mkUser('teacher', 'subject_teacher', { staff: {} });
    const owner$ = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321', process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    const signIn = await owner$.auth.signInWithPassword({ email: school.owner.email, password: HR_SEED_PASSWORD });
    expect(signIn.error).toBeNull();
    const registered = await owner$.rpc('register_biometric_device', { p_campus_id: school.campusId, p_device_serial: serial, p_label: label });
    expect(registered.error, `${label} registers the shared serial`).toBeNull();
    const device = registered.data![0]!;
    const mapped = await owner$.rpc('map_staff_device_code', { p_device_id: device.device_id, p_staff_device_code: '101', p_staff_id: teacher.staffId! });
    expect(mapped.error).toBeNull();
    schools.push({ ...school, teacher, deviceId: device.device_id as string, key: device.api_key as string, owner$ });
  }
  const [a, b] = schools as [(typeof schools)[number], (typeof schools)[number]];

  // The same school cannot register the serial a second time.
  const twice = await a.owner$.rpc('register_biometric_device', { p_campus_id: a.campusId, p_device_serial: serial, p_label: 'again' });
  expect(twice.error?.message).toContain('DEVICE_SERIAL_TAKEN');

  // School B's device sends a batch. It is signed with B's key, so it is B's device that receives it.
  const body = JSON.stringify({ punches: [{ code: '101', time: '2026-08-04T07:50:00+05:00', direction: 'in' }] });
  const fromB = await request.post('/api/webhooks/biometric', {
    data: body,
    headers: { 'content-type': 'application/json', 'x-device-serial': serial, 'x-signature': signBody(deriveSigningSecret(b.key), body) },
  });
  expect(fromB.status()).toBe(200);
  expect((await fromB.json()).result).toMatchObject({ inserted: 1 });

  const punchesB = await b.db.from('staff_biometric_punch').select('device_id').eq('tenant_id', b.tenantId);
  expect(punchesB.data).toEqual([{ device_id: b.deviceId }]);
  const punchesA = await a.db.from('staff_biometric_punch').select('device_id').eq('tenant_id', a.tenantId);
  expect(punchesA.data).toEqual([]);

  // A key that belongs to neither device is refused, with the same answer as for an unknown serial.
  const stranger = await request.post('/api/webhooks/biometric', {
    data: body,
    headers: { 'content-type': 'application/json', 'x-device-serial': serial, 'x-signature': signBody(deriveSigningSecret('f'.repeat(48)), body) },
  });
  expect(stranger.status()).toBe(401);

  // Audit HR-17. A suspended school's device is refused, with a correctly signed batch; the other
  // school's device, with the same serial, goes on working. Once the school is active again so does its own.
  const later = JSON.stringify({ punches: [{ code: '101', time: '2026-08-05T07:50:00+05:00', direction: 'in' }] });
  const send = (key: string) =>
    request.post('/api/webhooks/biometric', { data: later, headers: { 'content-type': 'application/json', 'x-device-serial': serial, 'x-signature': signBody(deriveSigningSecret(key), later) } });
  await b.db.from('tenant').update({ status: 'suspended' }).eq('id', b.tenantId);
  const refused = await send(b.key);
  expect(refused.status()).toBe(403);
  expect((await b.db.from('staff_biometric_punch').select('id').eq('tenant_id', b.tenantId)).data).toHaveLength(1);
  expect((await send(a.key)).status()).toBe(200);
  await b.db.from('tenant').update({ status: 'active' }).eq('id', b.tenantId);
  const back = await send(b.key);
  expect(back.status()).toBe(200);
  expect((await back.json()).result).toMatchObject({ inserted: 1 });
});
