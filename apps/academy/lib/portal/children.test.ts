import { describe, expect, it } from 'vitest';
import { PORTAL_CHILD_COOKIE, childCookie, isChildId, pickChild, splitLinked } from './children';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const OTHER = '99999999-9999-4999-8999-999999999999';

// Two children of one parent, as a portal page holds them.
const kids = [
  { studentId: A, enrolmentId: 'enr-a', sectionId: 'sec-a' },
  { studentId: B, enrolmentId: 'enr-b', sectionId: 'sec-b' },
];
const byEnrolment = { askedId: (c: (typeof kids)[number]) => c.enrolmentId, studentId: (c: (typeof kids)[number]) => c.studentId };

describe('pickChild', () => {
  it('shows the first child when nothing was asked for or remembered', () => {
    expect(pickChild(kids, byEnrolment)?.studentId).toBe(A);
  });

  it('shows the child the address asks for', () => {
    expect(pickChild(kids, { ...byEnrolment, asked: 'enr-b' })?.studentId).toBe(B);
  });

  it('opens on the child chosen last when the address names nobody', () => {
    expect(pickChild(kids, { ...byEnrolment, remembered: B })?.studentId).toBe(B);
  });

  it('lets the address win over what was remembered', () => {
    expect(pickChild(kids, { ...byEnrolment, asked: 'enr-a', remembered: B })?.studentId).toBe(A);
  });

  it('carries the choice between pages that name the child differently', () => {
    // Chosen on a page that names the section, read on one that names the student.
    const onTimetable = pickChild(kids, { asked: 'sec-b', askedId: (c) => c.sectionId, studentId: (c) => c.studentId });
    const onSyllabus = pickChild(kids, { askedId: (c) => c.studentId, studentId: (c) => c.studentId, remembered: onTimetable?.studentId });
    expect(onSyllabus?.studentId).toBe(B);
  });

  it('tells apart two children who sit in the same section', () => {
    // The timetable and homework pages name the section, which twins share, so their links name the child too.
    const twins = [
      { studentId: A, sectionId: 'sec-1' },
      { studentId: B, sectionId: 'sec-1' },
    ];
    const tapped = (child: string | undefined, section: string) =>
      pickChild(twins, { asked: child ?? section, askedId: (c) => (child ? c.studentId : c.sectionId), studentId: (c) => c.studentId, remembered: A });
    expect(tapped(B, 'sec-1')?.studentId).toBe(B);
    // An old link with only the section still opens, on the child chosen last.
    expect(tapped(undefined, 'sec-1')?.studentId).toBe(A);
  });

  it("never opens a child who is not in the parent's own list", () => {
    // Neither an address nor a remembered id can add a child: both are only matched against the list.
    expect(pickChild(kids, { ...byEnrolment, asked: 'enr-of-someone-else' })?.studentId).toBe(A);
    expect(pickChild(kids, { ...byEnrolment, remembered: OTHER })?.studentId).toBe(A);
    expect(pickChild([], { ...byEnrolment, asked: 'enr-a', remembered: A })).toBeUndefined();
  });

  it('ignores a remembered value that is not a plain id', () => {
    expect(pickChild(kids, { ...byEnrolment, remembered: `${B}; Path=/` })?.studentId).toBe(A);
    expect(pickChild(kids, { ...byEnrolment, remembered: '<script>' })?.studentId).toBe(A);
  });
});

describe('isChildId', () => {
  it('accepts an id and nothing else', () => {
    expect(isChildId(A)).toBe(true);
    for (const bad of [undefined, null, '', 'abc', `${A} `, `${A}\n`, `x${A}`]) expect(isChildId(bad)).toBe(false);
  });
});

describe('childCookie', () => {
  it('is kept to the portal, for a year, and is marked secure on a secure site', () => {
    const plain = childCookie(A, false);
    expect(plain).toBe(`${PORTAL_CHILD_COOKIE}=${A}; Path=/portal; Max-Age=31536000; SameSite=Lax`);
    expect(childCookie(A, true)).toBe(`${plain}; Secure`);
  });
});

describe('splitLinked', () => {
  it('separates children who have left from children waiting for a class', () => {
    const linked = ['active', 'on_leave', 'left', 'graduated', 'passed_out', 'transferred', 'struck_off', 'expelled', 'inactive'].map((status) => ({ status }));
    const { gone, waiting } = splitLinked(linked);
    expect(waiting.map((s) => s.status)).toEqual(['active', 'on_leave']);
    expect(gone.map((s) => s.status)).toEqual(['left', 'graduated', 'passed_out', 'transferred', 'struck_off', 'expelled', 'inactive']);
  });

  it('treats a status it has never seen as gone, so nobody is promised a class they will not get', () => {
    expect(splitLinked([{ status: 'something_new' }]).gone).toHaveLength(1);
  });

  it('is empty for a parent with no linked child', () => {
    expect(splitLinked([])).toEqual({ gone: [], waiting: [] });
  });
});
