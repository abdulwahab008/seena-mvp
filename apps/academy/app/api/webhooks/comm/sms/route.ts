import { NextRequest, NextResponse } from 'next/server';
import { keyMatches, signatureMatches, verifyWebhookSignature } from '@/lib/comm-webhook-verifier';
import { MAX_RECEIPT_BYTES, SCHOOL_ID, providerLabel, receiptFields } from '@/lib/comm/receipt-request';
import { supabaseServiceRole } from '@/lib/supabase/server';
import { failed } from '@/lib/observability/api';
import type { Json } from '@/lib/database.types';

// Delivery receipts for SMS ("delivered", "failed"), posted by an SMS company. No session exists
// for such a caller; a key is its only proof.
//
// Which school a receipt belongs to is decided by the key that checks out, never by what the
// caller writes in the address or in the body:
//   - `?tenant_id=<school>` only chooses WHICH school's key to try. If that school's own receipt
//     key verifies the request, the receipt reaches that school's messages and no others.
//   - otherwise the platform's key (COMM_WEBHOOK_SECRET) is tried, for a provider the platform
//     itself runs. Such a receipt names no school.
// A school's SMS company either signs the body (header x-comm-signature: HMAC-SHA256 in hex) or,
// if it cannot sign, sends the key itself in the header x-receipt-key.
export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  if (Buffer.byteLength(rawBody, 'utf8') > MAX_RECEIPT_BYTES) return NextResponse.json({ error: 'payload too large' }, { status: 413 });

  const signature = req.headers.get('x-comm-signature') || req.headers.get('x-signature');
  const db = supabaseServiceRole();

  let tenantId: string | null = null;
  let verified = false;
  const school = req.nextUrl.searchParams.get('tenant_id');
  if (school && SCHOOL_ID.test(school)) {
    const { data: key } = await db.rpc('sms_receipt_key_for', { p_tenant_id: school });
    if (typeof key === 'string' && key.length >= 32 && (signatureMatches(key, rawBody, signature) || keyMatches(key, req.headers.get('x-receipt-key')))) {
      verified = true;
      tenantId = school;
    }
  }
  if (!verified && verifyWebhookSignature(rawBody, signature)) verified = true;
  if (!verified) return NextResponse.json({ error: 'Unauthorized: Invalid or missing HMAC signature' }, { status: 401 });

  const fields = receiptFields(rawBody, req.headers.get('content-type'));
  if (!fields) return NextResponse.json({ error: 'Malformed payload' }, { status: 400 });

  // A label for the record. From the signed body only; a school's own company is always its gateway.
  const provider = tenantId ? 'http_sms' : (providerLabel(fields.provider) ?? 'sms_aggregator');

  const { data, error } = await db.rpc('apply_receipt', {
    p_provider: provider,
    p_payload: fields as Json,
    ...(tenantId ? { p_tenant_id: tenantId } : {}),
  });
  if (error) {
    if (error.message.includes('MISSING_PROVIDER_REF')) return NextResponse.json({ error: 'The receipt does not say which message it is about.' }, { status: 400 });
    return failed('api/webhooks/comm/sms', error, { error: 'processing failed' }, 500);
  }

  return NextResponse.json({ ok: true, result: data });
}
