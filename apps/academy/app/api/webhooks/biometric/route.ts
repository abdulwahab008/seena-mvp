import { NextRequest, NextResponse } from 'next/server';
import { supabaseServiceRole } from '@/lib/supabase/server';
import { verifySignature } from '@/lib/biometric/signature';
import { MAX_PUNCHES_PER_CALL, parseBatch } from '@/lib/biometric/payload';

// FR-D08 (ingest-biometric-punch): called by the on-premise agent that sits
// beside the fingerprint device. No user session - the device proves itself by
// signing the raw body with HMAC-SHA256 keyed by sha256(its device key).
//
//   x-device-serial: ZK-TEST-0001
//   x-signature:     hex(hmac_sha256(sha256(device_key), rawBody))
//   body:            { "punches": [{ "code": "101", "time": "2026-08-03T08:00:00+05:00", "direction": "in" }] }
//
// The batch may be hours or days old, out of order, or a retry; the database
// is idempotent on (device, code, punch_time) and derives each punch's own day.
export const maxDuration = 60;

// How many devices with one serial are tried. More than a handful of schools sharing a serial is
// not expected; the cap keeps an unsigned request from costing more than a few hash checks.
const MAX_DEVICES_PER_SERIAL = 25;

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const serial = req.headers.get('x-device-serial')?.trim();
  if (!serial) return NextResponse.json({ error: 'Missing x-device-serial.' }, { status: 401 });

  if (serial.length > 100) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });

  const admin = supabaseServiceRole();
  // A serial number is unique within a school, not across schools: two schools can own devices
  // that carry the same one (cheap devices ship with repeated or default serials), and one school
  // registering a serial must not stop another from registering its own. The serial only narrows
  // the search; the device is the one whose own key signed this body.
  const { data: candidates } = await admin
    .from('biometric_device')
    .select('id, api_key_hash')
    .eq('device_serial', serial)
    .eq('is_active', true)
    .order('created_at')
    .limit(MAX_DEVICES_PER_SERIAL);
  const signature = req.headers.get('x-signature');
  const device = (candidates ?? []).find((d) => verifySignature(d.api_key_hash, rawBody, signature));
  // Same answer for an unknown serial and a bad signature: do not reveal which devices exist.
  if (!device) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });

  const batch = parseBatch(rawBody);
  if (!batch.ok) return NextResponse.json({ error: batch.error, max: MAX_PUNCHES_PER_CALL }, { status: batch.status });

  const { data, error } = await admin.rpc('ingest_biometric_punches', { p_device_id: device.id, p_punches: batch.punches });
  if (error) {
    // A suspended or closed school's devices are refused (audit HR-17). The device proved who it
    // is with its own key, so saying why tells a stranger nothing.
    if (error.message.includes('TENANT_NOT_ACTIVE')) return NextResponse.json({ error: 'This school is not active.' }, { status: 403 });
    const status = error.message.includes('BATCH_TOO_LARGE') ? 413 : 500;
    return NextResponse.json({ error: status === 413 ? 'Batch too large.' : 'Could not ingest the batch.' }, { status });
  }
  return NextResponse.json({ ok: true, result: data });
}
