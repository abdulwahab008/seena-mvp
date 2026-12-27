// Honorifics and common first names that would make most usernames alike ("muhammad").
const SKIP = new Set(['muhammad', 'mohammad', 'muhammed', 'mohammed', 'mohd', 'md', 'm', 'syed', 'sayed', 'syeda', 'hafiz', 'hafiza', 'mr', 'mrs', 'ms', 'miss', 'dr', 'sir', 'madam']);
// Names that only mean something with the next word: Abdul Wahab is one name, not "Abdul".
const JOINS_NEXT = new Set(['abdul', 'abdur', 'abdus', 'abd', 'ghulam', 'abu', 'umm', 'ummay', 'noor', 'fazal', 'fazl', 'ata', 'atta', 'zia', 'shah']);

/**
 * "Muhammad Ali Khan" → "ali.khan", "Abdul Wahab" → "abdulwahab". With the school code it is the
 * sign-in name, ali.khan@seena001; a second Ali Khan in the school gets ali.khan2 (see createStaffLoginFor).
 */
export function staffUsername(fullName: string): string {
  const words = fullName
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const real = words.filter((w) => !SKIP.has(w));
  if (real.length === 0) return (words[0] ?? '').length >= 3 ? words[0]!.slice(0, 20) : 'staff';
  const [head, ...rest] = real;
  const first = JOINS_NEXT.has(head!) && rest.length ? `${head}${rest.shift()}` : head!;
  const last = rest.at(-1);
  const name = (last ? `${first.slice(0, 20)}.${last.slice(0, 11)}` : first.slice(0, 20));
  return name.length >= 3 ? name : 'staff';
}
