// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { NAV_SECTIONS, breadcrumbsFor, isPageHiddenFromRole, navSectionsForRole, type NavItem } from './navigation';

/** Every page an item opens: its tabs, or the item itself. */
const pages = (items: NavItem[]) => items.flatMap((i) => (i.tabs ? i.tabs.map((t) => t.href) : [i.href]));
import { canOpenFeesPath } from './auth/fee-access';
import { MARK_APPROVER_ROLES, MARK_UNLOCK_REQUESTER_ROLES } from './validation';

const APP_DIR = path.resolve(__dirname, '../app/(app)');

/** Every static route under app/(app) that has a page, e.g. /payroll/runs. */
function staticRoutes(dir: string, segments: string[] = []): string[] {
  const found: string[] = [];
  if (existsSync(path.join(dir, 'page.tsx')) && segments.length > 0) {
    found.push('/' + segments.join('/'));
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const name = entry.name;
    // dynamic detail pages are reached from a list; route groups add no path segment
    if (name.startsWith('[')) continue;
    const isGroup = name.startsWith('(') && name.endsWith(')');
    found.push(...staticRoutes(path.join(dir, name), isGroup ? segments : [...segments, name]));
  }
  return found;
}

// Pages that are deliberately not in the sidebar: reached from the header, or from a page of their own.
// Pages opened from a hub page rather than the sidebar.
const REACHED_ELSEWHERE = new Set(['/account', '/notifications', '/exams/mastery/capture', '/academic-setup/class-reports/class-list', '/students/reports/strength', '/students/reports/admission-form', '/staff/reports/strength', '/staff/reports/staff-list', '/staff/reports/attendance', '/staff/reports/leave', '/admissions', '/staff/directory']);

describe('sidebar', () => {
  const hrefs = new Set(NAV_SECTIONS.flatMap((s) => pages(s.items)));

  it('links to every page a staff member can use', () => {
    const orphans = staticRoutes(APP_DIR).filter((r) => !hrefs.has(r) && !REACHED_ELSEWHERE.has(r));
    expect(orphans).toEqual([]);
  });

  it('only links to pages that exist', () => {
    const routes = new Set(staticRoutes(APP_DIR));
    const dead = [...hrefs].filter((h) => !routes.has(h));
    expect(dead).toEqual([]);
  });
});

const ALL_ROLES = [
  'super_admin', 'owner', 'principal', 'vice_principal', 'admissions_officer', 'accountant', 'exam_controller',
  'head_of_department', 'class_teacher', 'subject_teacher', 'hr_manager', 'librarian', 'transport_manager',
  'receptionist', 'nurse', 'parent', 'student', 'none',
];

describe('the Fees section', () => {
  const feeItems = NAV_SECTIONS.find((s) => s.id === 'fees')!.items;

  it('lists exactly the pages each role is allowed to open', () => {
    for (const role of ALL_ROLES) {
      const shown = pages(navSectionsForRole(NAV_SECTIONS, role).find((s) => s.id === 'fees')?.items ?? []);
      const allowed = pages(feeItems).filter((href) => canOpenFeesPath(role, href));
      expect(shown, role).toEqual(allowed);
    }
  });

  it('is not in the sidebar of a teacher, a librarian or a nurse', () => {
    for (const role of ['class_teacher', 'subject_teacher', 'librarian', 'nurse', 'hr_manager', 'vice_principal']) {
      expect(navSectionsForRole(NAV_SECTIONS, role).some((s) => s.id === 'fees'), role).toBe(false);
    }
  });

  it('shows an accountant every fees page and an admissions officer the counter and two more', () => {
    expect(pages(navSectionsForRole(NAV_SECTIONS, 'accountant').find((s) => s.id === 'fees')!.items)).toEqual(pages(feeItems));
    expect(pages(navSectionsForRole(NAV_SECTIONS, 'admissions_officer').find((s) => s.id === 'fees')!.items)).toEqual([
      '/fees/concessions',
      '/fees/sibling-discounts',
      '/fees/counter',
    ]);
  });

  it('hides the restricted items when the role is unknown, and shows everything else', () => {
    const none = navSectionsForRole(NAV_SECTIONS, undefined);
    expect(none.some((s) => s.id === 'fees')).toBe(false);
    expect(none.some((s) => s.id === 'overview')).toBe(true);
  });
});

describe('sidebar by role (audit: everyone saw every module)', () => {
  const sectionIds = (role: string) => navSectionsForRole(NAV_SECTIONS, role).map((s) => s.id);

  it('shows the owner every section', () => {
    expect(sectionIds('owner')).toEqual(NAV_SECTIONS.map((s) => s.id));
  });

  it('keeps a subject teacher to teaching, attendance, exams and students', () => {
    const ids = sectionIds('subject_teacher');
    for (const hidden of ['setup', 'admissions', 'payroll', 'fees', 'expenses', 'settings', 'compliance', 'reports', 'library']) {
      expect(ids, hidden).not.toContain(hidden);
    }
    for (const shown of ['overview', 'students', 'academics', 'attendance', 'exams']) {
      expect(ids, shown).toContain(shown);
    }
    expect(navSectionsForRole(NAV_SECTIONS, 'subject_teacher').find((s) => s.id === 'staff')!.items.map((i) => i.href)).toContain('/leave');
  });

  it('gives the librarian the library and the admissions officer the front office', () => {
    expect(sectionIds('librarian')).toContain('library');
    expect(sectionIds('librarian')).not.toContain('payroll');
    expect(sectionIds('admissions_officer')).toContain('admissions');
    expect(sectionIds('admissions_officer')).not.toContain('payroll');
  });
});

describe('pages outside a role', () => {
  it('are hidden only when they are exact sidebar pages the role is not shown', () => {
    expect(isPageHiddenFromRole('/payroll/runs', 'subject_teacher')).toBe(true);
    expect(isPageHiddenFromRole('/payroll/runs', 'owner')).toBe(false);
    expect(isPageHiddenFromRole('/homework', 'subject_teacher')).toBe(false);
    expect(isPageHiddenFromRole('/exams/marks', 'class_teacher')).toBe(false);
    expect(isPageHiddenFromRole('/students/some-id', 'subject_teacher')).toBe(false);
    expect(isPageHiddenFromRole('/not-in-the-sidebar', 'subject_teacher')).toBe(false);
  });
});

describe('a teacher is not shown screens that only refuse them (audit UX-02)', () => {
  const hrefs = (role: string) => navSectionsForRole(NAV_SECTIONS, role).flatMap((s) => s.items.flatMap((i) => [i.href, ...(i.tabs?.map((t) => t.href) ?? [])]));

  it('keeps mark review to the roles its three pages accept', () => {
    // The sidebar's lists are written out there so the menu does not pull the whole validation file into every page.
    for (const role of ['class_teacher', 'subject_teacher', 'head_of_department']) {
      for (const href of ['/exams/moderation', '/exams/approvals', '/exams/unlocks']) expect(hrefs(role), `${role} ${href}`).not.toContain(href);
    }
    for (const role of MARK_APPROVER_ROLES) expect(hrefs(role), role).toEqual(expect.arrayContaining(['/exams/moderation', '/exams/approvals']));
    for (const role of MARK_UNLOCK_REQUESTER_ROLES) expect(hrefs(role), role).toContain('/exams/unlocks');
    // A vice principal may raise an unlock but neither moderates nor approves marks: the item opens on the one page they can use.
    expect(hrefs('vice_principal')).not.toContain('/exams/moderation');
    expect(navSectionsForRole(NAV_SECTIONS, 'vice_principal').find((s) => s.id === 'exams')!.items.find((i) => i.label === 'Mark Review')!.href).toBe('/exams/unlocks');
  });

  it('keeps set-up lists a teacher can only read out of the two teacher menus, and daily work in', () => {
    for (const role of ['class_teacher', 'subject_teacher']) {
      for (const href of ['/academic-setup/rooms', '/academic-setup/subjects', '/academic-setup/bell-templates', '/academic-setup/curriculum', '/exams/terms', '/consent']) {
        expect(hrefs(role), `${role} ${href}`).not.toContain(href);
      }
      for (const href of ['/attendance/register', '/exams/marks', '/homework', '/my-timetable', '/academic-setup/timetable', '/exams/datesheet', '/exams/subjects']) {
        expect(hrefs(role), `${role} ${href}`).toContain(href);
      }
      // With the two set-up tabs gone the Timetable item opens on the timetable itself.
      expect(navSectionsForRole(NAV_SECTIONS, role).find((s) => s.id === 'academics')!.items.find((i) => i.label === 'Timetable')!.href).toBe('/academic-setup/timetable');
    }
    for (const role of ['principal', 'head_of_department', 'exam_controller']) {
      expect(hrefs(role), role).toEqual(expect.arrayContaining(['/academic-setup/rooms', '/academic-setup/subjects', '/academic-setup/bell-templates', '/exams/terms']));
    }
    expect(hrefs('receptionist')).toContain('/consent');
  });
});

describe('breadcrumbs', () => {
  it('ends at the sidebar page when you are on it', () => {
    expect(breadcrumbsFor('/staff/reports')).toEqual([{ label: 'Staff' }, { label: 'Staff Reports', href: '/staff/reports' }]);
  });
  it('adds the page below it and links back up', () => {
    expect(breadcrumbsFor('/staff/reports/strength')).toEqual([{ label: 'Staff' }, { label: 'Staff Reports', href: '/staff/reports' }, { label: 'Staff strength' }]);
    expect(breadcrumbsFor('/staff/tickets/9b2f6c1e-1a2b-4c3d-8e9f-001122334455').at(-1)).toEqual({ label: 'Details' });
  });
});
