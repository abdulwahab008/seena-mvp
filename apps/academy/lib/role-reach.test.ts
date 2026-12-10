// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { everyoneReach, reachOf, staffRoleReach } from './role-reach';
import { NAV_SECTIONS, navSectionsForRole } from './navigation';
import { STAFF_ROLE_OPTIONS } from './staff-roles';

// The Roles screen (audit HR-07) tells an owner what each role opens. It must say exactly what the
// menu shows that role, no more and no less.
describe('what each role opens', () => {
  const menuPages = (role: string) =>
    navSectionsForRole(NAV_SECTIONS, role).flatMap((s) => s.items.flatMap((i) => (i.tabs ? i.tabs.map((t) => `${s.id}:${t.label}`) : [`${s.id}:${i.label}`])));

  it('lists every role a school can give, and the owner', () => {
    const listed = staffRoleReach().map((r) => r.role);
    expect([...listed].sort()).toEqual(['owner', ...STAFF_ROLE_OPTIONS.map((o) => o.value)].sort());
    expect(listed[0]).toBe('owner');
    expect(listed).toContain('storekeeper');
    expect(listed).toContain('hostel_warden');
  });

  it('adds up to the menu: what everyone has plus what the role adds is what the role sees', () => {
    const everyone = new Set(menuPages(''));
    for (const { role, areas } of staffRoleReach()) {
      const added = areas.flatMap((a) => a.pages.map((p) => `${a.id}:${p}`));
      expect([...everyone, ...added].sort(), role).toEqual(menuPages(role).sort());
      for (const page of added) expect(everyone.has(page), `${role} ${page}`).toBe(false);
    }
  });

  it('counts the pages it lists', () => {
    for (const r of staffRoleReach()) expect(r.pageCount, r.role).toBe(r.areas.reduce((n, a) => n + a.pages.length, 0));
  });

  it('says what every login has', () => {
    expect(everyoneReach().length).toBeGreaterThan(0);
    expect(everyoneReach()).toEqual(expect.arrayContaining(['Overview', 'Leave']));
    expect(everyoneReach()).not.toContain('Roll Call');
  });

  it('leaves out the pages of a module the school has switched off', () => {
    const on = { 'module.transport': true, 'module.expenses': true, 'module.homework': true };
    const withTransport = reachOf('transport_manager', on);
    const without = reachOf('transport_manager', { ...on, 'module.transport': false });
    expect(withTransport.areas.map((a) => a.id)).toContain('transport');
    expect(without.areas.map((a) => a.id)).not.toContain('transport');
    expect(without.pageCount).toBeLessThan(withTransport.pageCount);
  });

  it('shows the storekeeper the counter and the warden the roll call', () => {
    expect(reachOf('storekeeper').areas.flatMap((a) => a.pages)).toEqual(expect.arrayContaining(['Stores and Stock', 'Counter Sales']));
    expect(reachOf('hostel_warden').areas.flatMap((a) => a.pages)).toContain('Roll Call');
    expect(reachOf('accountant').areas.flatMap((a) => a.pages)).not.toContain('Roll Call');
  });
});
