import crypto from 'crypto';

// Checking who sent a delivery receipt.
//
// A receipt ("delivered", "failed") arrives from an SMS company or from WhatsApp with no session.
// The sender proves itself with a key we share with it. There are two kinds of key:
//   - a school's own receipt key, made on Communication → SMS provider. A receipt signed with it
//     reaches that school's messages only (app/api/webhooks/comm/sms).
//   - the platform's key (COMM_WEBHOOK_SECRET), for a provider the platform itself runs. It names
//     no school.

/** True when `signatureHeader` is the HMAC-SHA256 of `rawBody` under `secret`, in hex, with or without "sha256=". */
export function signatureMatches(secret: string | null | undefined, rawBody: string, signatureHeader: string | null): boolean {
  if (!secret || !signatureHeader || !signatureHeader.trim()) return false;
  const given = signatureHeader.replace(/^sha256=/i, '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(given)) return false;
  const givenBytes = Buffer.from(given, 'hex');
  // Some senders sign the body as they built it and then send it with a trailing line break.
  for (const body of [rawBody, rawBody.trim()]) {
    const expected = crypto.createHmac('sha256', secret).update(body, 'utf8').digest();
    if (crypto.timingSafeEqual(givenBytes, expected)) return true;
  }
  return false;
}

/** True when `given` is the key itself. Compared in constant time, and never true for an empty key. */
export function keyMatches(key: string | null | undefined, given: string | null): boolean {
  if (!key || !given) return false;
  const a = crypto.createHash('sha256').update(key, 'utf8').digest();
  const b = crypto.createHash('sha256').update(given.trim(), 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

// No fallback: a key that ships in source is not a key. Unset or short means every signature
// fails (fail closed), never "accept the default".
function usable(value: string | undefined): string | null {
  return value && value.length >= 16 ? value : null;
}

/** A receipt signed with the platform's own key (COMM_WEBHOOK_SECRET). */
export function verifyWebhookSignature(rawBody: string, signatureHeader: string | null): boolean {
  return signatureMatches(usable(process.env.COMM_WEBHOOK_SECRET), rawBody, signatureHeader);
}
