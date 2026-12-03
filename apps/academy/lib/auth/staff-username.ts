// Honorifics and common first names that would make most usernames alike ("muhammad014").
const SKIP = new Set(['muhammad', 'mohammad', 'muhammed', 'mohammed', 'mohd', 'md', 'm', 'syed', 'sayed', 'syeda', 'hafiz', 'hafiza', 'mr', 'mrs', 'ms', 'miss', 'dr', 'sir', 'madam']);

/** "Muhammad Ali" with code SA-MAIN-0022 → "ali022". Unique in a campus because the code is. */
export function staffUsername(fullName: string, employeeCode: string): string {
  const words = fullName
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const name = (words.find((w) => !SKIP.has(w)) ?? words[0] ?? 'staff').slice(0, 20);
  const number = String(Number(employeeCode.replace(/\D/g, '').slice(-6) || '0')).padStart(3, '0');
  return `${name.length >= 2 ? name : 'staff'}${number}`;
}
