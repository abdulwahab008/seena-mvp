// Honorifics and common first names that would make most usernames alike ("muhammad").
const SKIP = new Set(['muhammad', 'mohammad', 'muhammed', 'mohammed', 'mohd', 'md', 'm', 'syed', 'sayed', 'syeda', 'hafiz', 'hafiza', 'mr', 'mrs', 'ms', 'miss', 'dr', 'sir', 'madam']);

/**
 * "Muhammad Ali" → "ali". With the school code it is the sign-in name, ali@seena001; a second Ali in the
 * school gets ali2 (see createStaffLoginFor).
 */
export function staffUsername(fullName: string): string {
  const words = fullName
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const name = (words.find((w) => !SKIP.has(w)) ?? words[0] ?? '').slice(0, 20);
  return name.length >= 3 ? name : 'staff';
}
