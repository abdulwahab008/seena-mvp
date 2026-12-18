// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { NAV_SECTIONS, arrangeNav, navSectionsForRole } from './navigation';
import { menuFrontPage, shortMenu } from './short-menu';

const menuOf = (role: string, setupFinished = true) => arrangeNav(navSectionsForRole(NAV_SECTIONS, role), { setupFinished, hasStaffRecord: true });
const everyHref = new Set(NAV_SECTIONS.flatMap((s) => s.items.flatMap((i) => [i.href, ...(i.tabs?.map((t) => t.href) ?? [])])));

describe('short menu', () => {
  it('gives an owner a dozen entries that between them reach every section of the full menu', () => {
    const sections = menuOf('owner');
    const links = shortMenu(sections);
    expect(links.map((l) => l.label)).toEqual([
      'Home', 'Students', 'Attendance', 'Classes & Timetable', 'Exams & Results', 'Fees', 'Accounts & Salaries', 'Staff', 'Messages',
      'Transport, Hostel & Library', 'Reports', 'Settings',
    ]);
    expect(new Set(links.flatMap((l) => l.sectionIds))).toEqual(new Set(sections.map((s) => s.id)));
  });

  it('leads with Setup until the school has finished it', () => {
    expect(shortMenu(menuOf('owner', false))[0]).toMatchObject({ label: 'Setup', href: '/onboarding' });
    expect(shortMenu(menuOf('owner')).some((l) => l.id === 'setup')).toBe(false);
  });

  it('shows a role only its own entries, under the name of the one section it has', () => {
    const links = shortMenu(menuOf('storekeeper'));
    expect(links.map((l) => l.label)).toContain('Stores & Assets');
    expect(links.map((l) => l.label)).not.toContain('Fees');
    expect(menuFrontPage('fees', menuOf('storekeeper'))).toBeUndefined();
  });

  it('offers on a front page only jobs that are real pages the person has', () => {
    for (const role of ['owner', 'class_teacher', 'accountant', 'receptionist']) {
      const sections = menuOf(role);
      for (const link of shortMenu(sections)) {
        const page = menuFrontPage(link.id, sections);
        if (!page) continue;
        const mine = new Set(page.sections.flatMap((s) => s.items.flatMap((i) => [i.href, ...(i.tabs?.map((t) => t.href) ?? [])])));
        for (const task of page.tasks) expect(mine.has(task.href), `${role}: ${task.href}`).toBe(true);
      }
    }
    const owner = menuOf('owner');
    const ownerTasks = shortMenu(owner).flatMap((l) => menuFrontPage(l.id, owner)?.tasks ?? []);
    expect(ownerTasks.length).toBeGreaterThan(30);
    for (const task of ownerTasks) expect(everyHref.has(task.href), task.href).toBe(true);
  });
});
