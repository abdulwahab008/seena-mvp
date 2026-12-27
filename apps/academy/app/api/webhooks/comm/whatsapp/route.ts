import { NextRequest, NextResponse } from 'next/server';
import { signatureMatches, verifyWebhookSignature } from '@/lib/comm-webhook-verifier';
import { MAX_RECEIPT_BYTES, receiptFields, whatsAppChallenge, whatsAppStatuses } from '@/lib/comm/receipt-request';
import { supabaseServiceRole } from '@/lib/supabase/server';
import { failed } from '@/lib/observability/api';
import type { Json } from '@/lib/database.types';

// Delivery receipts from the WhatsApp Cloud API. The WhatsApp number is the platform's, so the key
// is the platform's too and a receipt names no school: it is matched to the message it is about.
//
// Meta signs every notice with the app secret (header x-hub-signature-256). WHATSAPP_APP_SECRET
// holds it. A provider that relays receipts to us in our own flat shape signs with
// COMM_WEBHOOK_SECRET (header x-comm-signature).

const appSecret = () => {
  const secret = process.env.WHATSAPP_APP_SECRET;
  return secret && secret.length >= 16 ? secret : null;
};

// Meta calls this once, when the webhook address is entered in its dashboard, to check the address
// is ours: it sends the token we chose (WHATSAPP_VERIFY_TOKEN) and expects its challenge back.
export async function GET(req: NextRequest) {
  const challenge = whatsAppChallenge(req.nextUrl.searchParams, process.env.WHATSAPP_VERIFY_TOKEN);
  if (challenge === null) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  return new NextResponse(challenge, { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  if (Buffer.byteLength(rawBody, 'utf8') > MAX_RECEIPT_BYTES) return NextResponse.json({ error: 'payload too large' }, { status: 413 });

  const fromMeta = signatureMatches(appSecret(), rawBody, req.headers.get('x-hub-signature-256'));
  const fromRelay = !fromMeta && verifyWebhookSignature(rawBody, req.headers.get('x-comm-signature') || req.headers.get('x-hub-signature-256'));
  if (!fromMeta && !fromRelay) return NextResponse.json({ error: 'Unauthorized: Invalid or missing HMAC signature' }, { status: 401 });

  const fields = receiptFields(rawBody, 'application/json');
  if (!fields) return NextResponse.json({ error: 'Malformed payload' }, { status: 400 });

  // One notice from Meta can carry several statuses, and it also carries things that are not
  // receipts (incoming messages). A notice with no status in it is accepted and nothing is done:
  // answering anything but 200 makes Meta send it again for days.
  const statuses = whatsAppStatuses(fields);
  const db = supabaseServiceRole();
  const results: unknown[] = [];
  for (const status of statuses) {
    const { data, error } = await db.rpc('apply_receipt', { p_provider: 'whatsapp_cloud_api', p_payload: status as Json });
    if (error) return failed('api/webhooks/comm/whatsapp', error, { error: 'processing failed' }, 500);
    results.push(data);
  }

  return NextResponse.json({ ok: true, applied: results.length, result: results.length === 1 ? results[0] : results });
}
