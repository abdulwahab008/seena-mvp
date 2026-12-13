import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NAV_SECTIONS } from '@/lib/navigation';
import { RESTRICTED_MODULES, canOpenModule } from './module-access';

const under = (href: string, module: string) => href === module || href.startsWith(`${module}/`);

describe('restricted areas', () => {
  it('lets in exactly the listed roles', () => {
    expect(canOpenModule('accountant', '/payroll')).toBe(true);
    expect(canOpenModule('hr_manager', '/payroll')).toBe(true);
    expect(canOpenModule('class_teacher', '/payroll')).toBe(false);
    expect(canOpenModule('librarian', '/accounts')).toBe(false);
    expect(canOpenModule('vice_principal', '/expenses')).toBe(true);
    expect(canOpenModule('accountant', '/users')).toBe(false);
    expect(canOpenModule('parent', '/payroll')).toBe(false);
    // The school's own set-up pages.
    expect(canOpenModule('owner', '/branding')).toBe(true);
    expect(canOpenModule('principal', '/branding')).toBe(false);
    expect(canOpenModule('principal', '/sessions')).toBe(true);
    expect(canOpenModule('vice_principal', '/sessions')).toBe(false);
    expect(canOpenModule('receptionist', '/consent')).toBe(true);
    expect(canOpenModule('class_teacher', '/consent')).toBe(false);
    expect(canOpenModule('admissions_officer', '/settings')).toBe(true);
    expect(canOpenModule('accountant', '/settings')).toBe(false);
  });

  it('refuses a session whose role is unknown', () => {
    expect(canOpenModule(undefined, '/payroll')).toBe(false);
    expect(canOpenModule(null, '/users')).toBe(false);
    expect(canOpenModule({ role: 'owner' }, '/users')).toBe(false);
  });

  it('leaves every other area to its own pages', () => {
    expect(canOpenModule('class_teacher', '/students')).toBe(true);
    expect(canOpenModule(undefined, '/library')).toBe(true);
  });

  // The menu and the gate are the two halves of one decision: a role must never be shown a link
  // that the gate then refuses.
  it('never refuses a page that the menu offers to that role', () => {
    const offered: { href: string; roles: readonly string[] | undefined }[] = NAV_SECTIONS.flatMap((section) =>
      section.items.flatMap((item) =>
        item.tabs ? item.tabs.map((tab) => ({ href: tab.href, roles: tab.roles ?? item.roles })) : [{ href: item.href, roles: item.roles }],
      ),
    );
    for (const [module, { roles }] of Object.entries(RESTRICTED_MODULES)) {
      const links = offered.filter((link) => under(link.href, module));
      expect(links.length, `${module} has no page in the menu`).toBeGreaterThan(0);
      for (const link of links) {
        expect(link.roles, `${link.href} is offered to everyone but ${module} is restricted`).toBeDefined();
        const refused = (link.roles ?? []).filter((role) => !roles.includes(role));
        expect(refused, `${link.href} is offered to ${refused.join(', ')} but ${module} refuses them`).toEqual([]);
      }
    }
  });

  it('has a gate in place for every restricted area', () => {
    for (const area of Object.keys(RESTRICTED_MODULES)) {
      const layout = join(process.cwd(), 'app', '(app)', area.slice(1), 'layout.tsx');
      expect(existsSync(layout), `${area} is listed as restricted but has no layout.tsx`).toBe(true);
      const source = readFileSync(layout, 'utf8');
      expect(source, `${layout} does not gate ${area}`).toContain(`module="${area}"`);
    }
  });
});
