import { toPkMobile } from './student-import';

/**
 * A mobile number in international form, or null.
 *
 * A Pakistani mobile in any of its usual spellings (0300 1234567, 3001234567, +92 300 1234567)
 * becomes +92…, exactly as toPkMobile() reads it. A number from abroad is accepted only when it
 * is written with + or 00 and its country code (+971 50 1234567, 0044 7700 900123): without one
 * there is no telling which country a string of digits belongs to. Mirrors
 * public.normalize_phone_e164() in the database.
 */
export function toMobileE164(value: string): string | null {
  const pk = toPkMobile(value);
  if (pk) return pk;
  let v = value.replace(/[^0-9+]/g, '');
  if (/^00[1-9]/.test(v)) v = `+${v.slice(2)}`;
  // A number that starts +92 is Pakistani: if the rule above did not accept it, it is wrong.
  if (/^\+[1-9][0-9]{7,14}$/.test(v) && !v.startsWith('+92')) return v;
  return null;
}

/** True for a number the school's own SMS route can reach (Pakistani mobiles only). */
export function isPkMobile(e164: string | null | undefined): boolean {
  return typeof e164 === 'string' && /^\+923\d{9}$/.test(e164);
}
