/**
 * Which child a parent is looking at.
 *
 * A parent with two children picks one on any portal page; the next page they open shows the
 * same child. The pages name the child in their own address in three ways (the enrolment, the
 * section or the student), so what is remembered is the one thing they share: the student.
 */

/** The cookie that holds the student last chosen. A display preference only; see pickChild. */
export const PORTAL_CHILD_COOKIE = 'portal_child';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Anything that is not a plain id is ignored, so the cookie can never carry text into a page. */
export function isChildId(value: string | null | undefined): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/**
 * The child a page should show: the one its address asks for, else the one chosen last, else
 * the first.
 *
 * `children` is always the list the database returned for this parent, which the access rules
 * limit to their own children. Both the address and the remembered id are only ever matched
 * against that list, so neither can open a child who is not theirs: an unknown id falls through
 * to the next choice.
 */
export function pickChild<T>(
  children: readonly T[],
  how: {
    /** The value in the page's address, if any. */
    asked?: string | null;
    /** What the address names on this page: the enrolment, the section or the student. */
    askedId: (child: T) => string;
    /** The student chosen last (from the cookie). */
    remembered?: string | null;
    studentId: (child: T) => string;
  },
): T | undefined {
  if (how.asked) {
    const hits = children.filter((c) => how.askedId(c) === how.asked);
    // Two children can match one address (siblings in the same section): then the one chosen last, if it is one of them.
    const hit = hits.find((c) => isChildId(how.remembered) && how.studentId(c) === how.remembered) ?? hits[0];
    if (hit) return hit;
  }
  if (isChildId(how.remembered)) {
    const hit = children.find((c) => how.studentId(c) === how.remembered);
    if (hit) return hit;
  }
  return children[0];
}

/** The cookie text that remembers a child for a year, on the portal only. */
export function childCookie(studentId: string, secure: boolean): string {
  return `${PORTAL_CHILD_COOKIE}=${encodeURIComponent(studentId)}; Path=/portal; Max-Age=31536000; SameSite=Lax${secure ? '; Secure' : ''}`;
}

/**
 * Why a parent with linked children has none to show.
 *
 * A child who has left, passed out or been transferred is `gone`: the portal shows current
 * students only. A child still on the school's roll but not in a class this session (admitted
 * and not yet placed, or between sessions) is `waiting`, and will appear without the parent
 * doing anything. Telling either of them "no child is linked" would be wrong.
 */
const STILL_ON_ROLL = new Set(['active', 'on_leave']);

export function splitLinked<T extends { status: string }>(students: readonly T[]): { gone: T[]; waiting: T[] } {
  return {
    gone: students.filter((s) => !STILL_ON_ROLL.has(s.status)),
    waiting: students.filter((s) => STILL_ON_ROLL.has(s.status)),
  };
}
