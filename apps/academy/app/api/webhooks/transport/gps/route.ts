import { NextRequest, NextResponse } from 'next/server';
import { supabaseServiceRole } from '@/lib/supabase/server';
import { GpsPayloadError, adapterFor } from '@/lib/transport/gps-adapter';
import { loose } from '@/lib/transport/rpc';

// FR-P06 ingest hook. One way in, and it fails closed:
//   x-device-key: "<credential id>.<secret>", made on the Live tracking page (only a hash is
//   stored). The key names the school; nothing the caller writes in the address does.
// There used to be a second way: one key shared by every school's tracker vendor
// (TRANSPORT_GPS_WEBHOOK_SECRET) with the school named in the address, outside what the key
// covered, so whoever held it could post positions for any school. It is gone; a vendor's cloud
// that forwards batches uses the school's own device key like a tracker does.
// ?vendor= selects the payload adapter (default: the documented generic format).
// When the school's transport_gps flag is off the answer is 404 and nothing is
// written. Batches are capped at 100 pings.
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 256 * 1024;

const json = (body: unknown, status: number) => NextResponse.json(body, { status });

export async function POST(req: NextRequest) {
  const raw = await req.text();
  // 100 pings are a few kilobytes; anything near this size is not a batch of pings.
  if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) return json({ error: 'payload too large' }, 413);
  const db = loose(supabaseServiceRole());

  let tenantId: string | null = null;
  const deviceKey = req.headers.get('x-device-key');
  if (deviceKey && deviceKey.length <= 200) {
    const { data } = await db.rpc('verify_gps_credential', { p_key: deviceKey });
    tenantId = (data as string | null) ?? null;
  }
  if (!tenantId) return json({ error: 'unauthorized' }, 401);

  const adapter = adapterFor(req.nextUrl.searchParams.get('vendor'));
  if (!adapter) return json({ error: 'unknown vendor' }, 400);

  let pings;
  try {
    pings = adapter.parse(JSON.parse(raw));
  } catch (e) {
    return json({ error: e instanceof GpsPayloadError ? e.message : 'malformed payload' }, 400);
  }
  if (pings.length === 0) return json({ accepted: 0, duplicates: 0, rejected: 0 }, 200);
  if (pings.length > 100) return json({ error: 'at most 100 pings per request' }, 413);

  const { data, error } = await db.rpc('ingest_vehicle_pings', { p_tenant_id: tenantId, p_pings: pings });
  if (error) {
    if (error.message.includes('FEATURE_OFF')) return json({ error: 'not found' }, 404);
    // Not reached through this route (a key of a school that is not active opens nothing, so the
    // answer above was 401), but the function refuses too.
    if (error.message.includes('TENANT_NOT_ACTIVE')) return json({ error: 'unauthorized' }, 401);
    if (error.message.includes('BATCH_TOO_LARGE')) return json({ error: 'at most 100 pings per request' }, 413);
    return json({ error: 'ingest failed' }, 500);
  }
  return json(data, 200);
}
