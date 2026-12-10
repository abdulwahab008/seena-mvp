// One place for what the server writes down when something goes wrong.
//
// Every line is a single JSON object on stdout/stderr, which is what the host's log viewer and
// any log drain expect. No file here imports server-only code, so it is safe to use from the
// middleware, route handlers, server actions and the instrumentation hooks alike.

export type LogLevel = 'error' | 'warn' | 'info';
export type LogFields = Record<string, string | number | boolean | null | undefined>;

const MAX_FIELD = 600;

/**
 * Takes personal details out of a message before it is stored or sent anywhere.
 *
 * Database messages can quote the row they refused ("Key (cnic)=(35202-...) already exists"), so
 * an error log would otherwise collect phone numbers, CNICs and e-mail addresses.
 */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

function redactPart(text: string): string {
  return text
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g, '[token]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    // a CNIC written with its dashes
    .replace(/\b\d{5}-\d{7}-\d\b/g, '[number]')
    // a mobile number written with spaces or dashes
    .replace(/(?:\+?92|\b0)[\s-]?3\d{2}[\s-]?\d{7}\b/g, '[number]')
    // any other run of nine or more digits (a phone number or CNIC typed without separators)
    .replace(/\+?\b\d{9,}\b/g, '[number]');
}

export function redact(text: string): string {
  // Record ids are kept: they are what lets someone find the row the message is about.
  const ids = text.match(UUID) ?? [];
  const parts = text.split(UUID).map(redactPart);
  return parts.reduce((out, part, i) => out + part + (ids[i] ?? ''), '');
}

const UUID_ONLY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The address a request was for, made safe to write down.
 *
 * The query string is dropped: it can carry a reset code, an invite token or what someone searched
 * for. A long random part of the path is replaced too, because invite, activation, share and
 * calendar links carry their secret there (/accept-invite/<token>). Record ids are kept.
 */
export function pathOnly(pathOrUrl: string | null | undefined): string | null {
  if (!pathOrUrl) return null;
  const cut = pathOrUrl.search(/[?#]/);
  const path = cut === -1 ? pathOrUrl : pathOrUrl.slice(0, cut);
  return path
    .split('/')
    .map((part) => (/^[A-Za-z0-9_-]{24,}$/.test(part) && !UUID_ONLY.test(part) ? '[token]' : part))
    .join('/');
}

export function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object' && 'message' in error && typeof (error as { message: unknown }).message === 'string') {
    return (error as { message: string }).message;
  }
  try {
    return JSON.stringify(error) ?? String(error);
  } catch {
    return String(error);
  }
}

// Only free text is redacted. The other fields are written by this code (a job name, a route, an
// error code, the reference number on the error screen) and must come through unchanged.
const FREE_TEXT = new Set(['message', 'detail', 'details', 'hint']);

/** One field, ready to be written down or sent: free text redacted, everything cut to a sane length. */
export function tidyField(key: string, value: LogFields[string], max = MAX_FIELD): LogFields[string] {
  if (typeof value !== 'string') return value;
  return (FREE_TEXT.has(key) ? redact(value) : value).slice(0, max);
}

function tidy(fields: LogFields): LogFields {
  const out: LogFields = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    out[key] = tidyField(key, value);
  }
  return out;
}

/** Writes one structured line. Returns the object written, which the tests and the alert sender use. */
export function logEvent(level: LogLevel, event: string, fields: LogFields = {}): LogFields {
  const record = { level, event, time: new Date().toISOString(), ...tidy(fields) };
  const line = JSON.stringify(record);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
  return record;
}
