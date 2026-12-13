/**
 * Finding a student from what was typed in a GR number box (audit UX-08).
 *
 * The forms that take a GR number send it as typed, and their actions find the student with an
 * exact match among students who are not deleted. The box shows whose number it is before the
 * form is sent, using the same rule, and offers students whose name or GR number starts with
 * what was typed when nothing matches exactly. Pure helpers here; the query is in
 * gr-lookup-actions.ts.
 */

export type GrStudent = {
  gr: string;
  name: string;
  /** "Class 5 Blue", or '' when the student has no current class. */
  className: string;
  /** student.status: active, left, graduated, withdrawn... */
  status: string;
};

export type GrLookup = {
  /** The student the form would use: exact GR number, not deleted. */
  exact: GrStudent | null;
  /** Other students whose GR number starts with, or whose name contains, the text (up to 8). */
  matches: GrStudent[];
};

export const NO_LOOKUP: GrLookup = { exact: null, matches: [] };

/** The longest GR number any form accepts is 40 characters; a longer text is not looked up. */
export const MAX_GR_QUERY = 40;

/** The text to look up, or null when there is nothing worth asking about. */
export function grQuery(raw: string): string | null {
  const q = raw.trim();
  if (!q || q.length > MAX_GR_QUERY) return null;
  return q;
}

/** Names are searched from two characters, so one letter does not list half the school. */
export function searchesNames(q: string): boolean {
  return q.length >= 2;
}

/** Escapes the LIKE wildcards in typed text. */
export function likeEscape(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** "Ayesha Khan · Class 5 Blue", with the status when the student is not active. */
export function describeStudent(s: GrStudent): string {
  const parts = [s.name, s.className || 'no current class'];
  if (s.status && s.status !== 'active') parts.push(s.status.replace(/_/g, ' '));
  return parts.join(' · ');
}

/** Exact match first, then the rest without repeats, at most `limit`. */
export function mergeMatches(exact: GrStudent | null, groups: GrStudent[][], limit = 8): GrLookup {
  const seen = new Set<string>(exact ? [exact.gr] : []);
  const matches: GrStudent[] = [];
  for (const group of groups) {
    for (const s of group) {
      if (seen.has(s.gr)) continue;
      seen.add(s.gr);
      matches.push(s);
      if (matches.length >= limit) return { exact, matches };
    }
  }
  return { exact, matches };
}
