import { logEvent, tidyField, type LogFields } from './log';
import { BRAND_NAME } from '@/lib/brand';

// Alerts: a short message posted to a chat webhook when the server hits something nobody planned
// for. Nothing is sent unless ALERT_WEBHOOK_URL is set.
//
//   ALERT_WEBHOOK_URL     where to post (a Slack, Discord, Teams or Google Chat incoming webhook,
//                         or any address that accepts a JSON POST)
//   ALERT_WEBHOOK_FORMAT  "slack" (default; sends {"text": …}), "discord" (sends {"content": …})
//                         or "json" (sends the whole record)
//
// The same fault is announced at most once every ten minutes, and no more than twenty alerts go
// out in any ten minutes, so an outage does not flood the channel. The limits are kept in memory,
// per server instance: enough to stop a flood, not an exact count.

const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 20;
const SEND_TIMEOUT_MS = 3000;

const lastSent = new Map<string, number>();
let windowStart = 0;
let sentInWindow = 0;

export function resetAlertLimitsForTests(): void {
  lastSent.clear();
  windowStart = 0;
  sentInWindow = 0;
}

function mayAnnounce(key: string, now: number): boolean {
  if (now - windowStart > WINDOW_MS) {
    windowStart = now;
    sentInWindow = 0;
    for (const [k, at] of lastSent) if (now - at > WINDOW_MS) lastSent.delete(k);
  }
  const previous = lastSent.get(key);
  if (previous !== undefined && now - previous < WINDOW_MS) return false;
  if (sentInWindow >= MAX_PER_WINDOW) return false;
  lastSent.set(key, now);
  sentInWindow += 1;
  return true;
}

export function alertBody(format: string | undefined, title: string, fields: LogFields): Record<string, unknown> {
  const lines = [title];
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null || value === '') continue;
    lines.push(`${key}: ${tidyField(key, value, 300)}`);
  }
  const text = lines.join('\n');
  if (format === 'discord') return { content: text.slice(0, 1900) };
  if (format === 'json') return { title, ...Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, tidyField(key, value)])) };
  return { text };
}

/**
 * Posts an alert if a webhook is configured and this fault has not just been announced.
 * Never throws: a broken alert channel must not break the request that hit the fault.
 * Resolves to true when a message was actually sent.
 */
export async function sendAlert(key: string, title: string, fields: LogFields = {}): Promise<boolean> {
  const url = process.env.ALERT_WEBHOOK_URL;
  if (!url) return false;
  if (!mayAnnounce(key, Date.now())) return false;
  try {
    const where = process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? 'unknown';
    const body = alertBody(process.env.ALERT_WEBHOOK_FORMAT, `[${BRAND_NAME} · ${where}] ${title}`, fields);
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!response.ok) {
      logEvent('warn', 'alert_not_delivered', { status: response.status });
      return false;
    }
    return true;
  } catch (error) {
    logEvent('warn', 'alert_not_delivered', { message: error instanceof Error ? error.name : 'unknown' });
    return false;
  }
}
