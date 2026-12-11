/**
 * Money typed by a person, turned into paisa.
 *
 * The text is read digit by digit and never becomes a floating-point number, so "1234.57" is
 * exactly 123457 paisa. Anything that is not a plain amount is refused rather than guessed at:
 * "12abc", "1e5", "-50", "10.005" and "" all give null. (parseFloat would have read the first as
 * 12, the second as 100000, and rounded the fourth up or down depending on the number.)
 *
 * Commas between thousands and spaces around the amount are allowed, because people type them.
 * Zero is a valid amount; a caller that needs more than zero checks for it.
 */
export function parseRupees(input: unknown): number | null {
  if (typeof input !== 'string' && typeof input !== 'number') return null;
  const text = String(input).trim().replace(/,/g, '');
  const match = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0') || '0');
}

/** The same, for a field that may be left empty: empty is `blank`, anything else must be an amount. */
export function parseOptionalRupees(input: unknown, blank = 0): number | null {
  if (input === null || input === undefined || String(input).trim() === '') return blank;
  return parseRupees(input);
}

/**
 * A percentage typed by a person: a plain number from 0 to 100 with at most two decimals.
 * Empty counts as zero. Anything else gives null.
 */
export function parsePercent(input: unknown): number | null {
  if (input === null || input === undefined || String(input).trim() === '') return 0;
  const text = String(input).trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text)) return null;
  const value = Number(text);
  return value <= 100 ? value : null;
}
