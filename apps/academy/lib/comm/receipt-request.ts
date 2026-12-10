// Reading a delivery receipt that an SMS company or WhatsApp posts to us. Nothing here touches the
// network or the database, so every rule can be tested directly.

export const SCHOOL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The most a receipt may weigh. A real one is a few hundred bytes. */
export const MAX_RECEIPT_BYTES = 64 * 1024;

export type ReceiptFields = Record<string, unknown>;

/**
 * The fields of a receipt, from a JSON object or from a form body (`msgid=…&status=…`), which is
 * what many SMS companies send. Null when the body is neither.
 */
export function receiptFields(rawBody: string, contentType: string | null): ReceiptFields | null {
  const body = rawBody.trim();
  if (!body) return null;
  const type = (contentType ?? '').toLowerCase();
  if (type.includes('application/x-www-form-urlencoded') || (!body.startsWith('{') && !body.startsWith('[') && body.includes('='))) {
    const fields: ReceiptFields = {};
    for (const [key, value] of new URLSearchParams(body)) fields[key] = value;
    return Object.keys(fields).length > 0 ? fields : null;
  }
  try {
    const parsed: unknown = JSON.parse(body);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as ReceiptFields) : null;
  } catch {
    return null;
  }
}

/** A provider's name as it may be stored: short, lower case, no surprises. Anything else is dropped. */
export function providerLabel(value: unknown): string | null {
  return typeof value === 'string' && /^[a-z0-9_]{1,40}$/.test(value) ? value : null;
}

// ── WhatsApp Cloud API ──────────────────────────────────────────────────────────────────────────

export type WhatsAppStatus = { provider_ref: string; status: string; recipient?: string; timestamp?: string; error_code?: string; error_title?: string };

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : typeof value === 'number' ? String(value) : undefined);

/**
 * The delivery statuses inside a WhatsApp Cloud API notice. Meta sends
 * `{ object, entry: [{ changes: [{ value: { statuses: [{ id, status, recipient_id, errors }] } }] }] }`
 * and may put several statuses in one notice. Incoming messages and anything else in the notice
 * are not receipts and are left out. A notice in our own flat shape (`{ provider_ref, status }`) is
 * returned as one status, so a platform provider that relays WhatsApp receipts keeps working.
 */
export function whatsAppStatuses(fields: ReceiptFields, limit = 200): WhatsAppStatus[] {
  const found: WhatsAppStatus[] = [];
  for (const entry of asList(fields.entry)) {
    for (const change of asList(asRecord(entry)?.changes)) {
      for (const item of asList(asRecord(asRecord(change)?.value)?.statuses)) {
        const status = asRecord(item);
        const id = text(status?.id);
        const state = text(status?.status);
        if (!id || !state) continue;
        const error = asRecord(asList(status?.errors)[0]);
        found.push({
          provider_ref: id,
          status: state.toLowerCase(),
          recipient: text(status?.recipient_id),
          timestamp: text(status?.timestamp),
          error_code: text(error?.code),
          error_title: text(error?.title),
        });
        if (found.length >= limit) return found;
      }
    }
  }
  if (found.length > 0 || fields.entry !== undefined) return found;

  const id = text(fields.provider_ref) ?? text(fields.message_id) ?? text(fields.id);
  const state = text(fields.status);
  return id && state ? [{ provider_ref: id, status: state.toLowerCase() }] : [];
}

/**
 * Meta's check that the address is ours, made once when the webhook is set up: it sends a token we
 * chose and a challenge, and expects the challenge back. Returns the challenge to echo, or null.
 */
export function whatsAppChallenge(params: URLSearchParams, verifyToken: string | undefined): string | null {
  if (!verifyToken || verifyToken.length < 16) return null;
  if (params.get('hub.mode') !== 'subscribe') return null;
  const given = params.get('hub.verify_token');
  const challenge = params.get('hub.challenge');
  if (!given || !challenge || challenge.length > 200) return null;
  // Lengths differ → not equal; equal lengths are compared without stopping at the first difference.
  if (given.length !== verifyToken.length) return null;
  let diff = 0;
  for (let i = 0; i < given.length; i += 1) diff |= given.charCodeAt(i) ^ verifyToken.charCodeAt(i);
  return diff === 0 ? challenge : null;
}
