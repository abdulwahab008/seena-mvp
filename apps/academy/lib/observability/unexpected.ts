import { sendAlert } from './alert';
import { logEvent, messageOf } from './log';

// This file is imported by helpers that browser code also imports, so it must not import anything
// server-only. The server registers a way to keep itself alive until an alert has gone out (see
// instrumentation.ts); in a browser, a script or a unit test there is none, and none is needed.
const KEEP_ALIVE = Symbol.for('seena.observability.keepAlive');
type KeepAlive = (work: Promise<unknown>) => void;

export function registerKeepAlive(keepAlive: KeepAlive): void {
  (globalThis as Record<symbol, unknown>)[KEEP_ALIVE] = keepAlive;
}

/**
 * For the last line of an error mapper: the error was not one the screen has words for.
 *
 * Writes the original message to the server log (it used to be thrown away), raises an alert, and
 * returns the sentence to show the user, so a mapper can end with
 *
 *   return known.find(([k]) => message.includes(k))?.[1] ?? unexpected(message, 'attendance/periods');
 *
 * `source` names the screen or action, so the log line says where to look.
 */
export function unexpected(original: unknown, source: string, shown = 'Something went wrong. Please try again.'): string {
  const message = messageOf(original);
  logEvent('error', 'unexpected_error', { source, message });
  const alert = sendAlert(`unexpected:${source}:${message.slice(0, 80)}`, 'An action failed with an error the screen has no words for', { source, message });
  const keepAlive = (globalThis as Record<symbol, unknown>)[KEEP_ALIVE] as KeepAlive | undefined;
  try {
    keepAlive?.(alert);
  } catch {
    // Not inside a request: the alert is already on its way and there is nothing to keep alive.
  }
  return shown;
}
