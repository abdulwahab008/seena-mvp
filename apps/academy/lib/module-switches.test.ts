// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { SWITCHED_AREAS, switchFor } from './module-switches';
import { NAV_SECTIONS } from './navigation';
import { PORTAL_PAGES, portalPagesFor } from './portal/pages';

const APP = path.resolve(__dirname, '../app');

/** The folder that holds an area's pages: staff areas live in the (app) group, portals do not. */
function folderOf(area: string): string {
  const inPortal = area.startsWith('/portal/') || area.startsWith('/student/');
  return path.join(APP, inPortal ? '' : '(app)', ...area.split('/').filter(Boolean));
}

describe('module switches', () => {
  it('closes every switched area at its top with <FeatureGate>', () => {
    for (const area of Object.keys(SWITCHED_AREAS)) {
      const layout = path.join(folderOf(area), 'layout.tsx');
      expect(existsSync(layout), `${area} has no layout.tsx`).toBe(true);
      const source = readFileSync(layout, 'utf8');
      expect(source, `${layout} does not gate ${area}`).toContain(`<FeatureGate area="${area}"`);
    }
  });

  it('words the screen for a parent or a student in their portals', () => {
    for (const area of Object.keys(SWITCHED_AREAS)) {
      const source = readFileSync(path.join(folderOf(area), 'layout.tsx'), 'utf8');
      if (area.startsWith('/portal/')) expect(source).toContain('portal="parent"');
      else if (area.startsWith('/student/')) expect(source).toContain('portal="student"');
      else expect(source).not.toContain('portal=');
    }
  });

  it('finds the switch for a page inside an area, and none for a page outside', () => {
    expect(switchFor('/transport')).toBe('module.transport');
    expect(switchFor('/transport/routes')).toBe('module.transport');
    expect(switchFor('/portal/homework')).toBe('module.homework');
    expect(switchFor('/student/homework/abc')).toBe('module.homework');
    expect(switchFor('/expenses/petty-cash')).toBe('module.expenses');
    expect(switchFor('/transportation')).toBeUndefined();
    expect(switchFor('/fees/counter')).toBe('module.fees');
    expect(switchFor('/students')).toBeUndefined();
    expect(switchFor('/portal/fees')).toBe('module.fees');
    expect(switchFor('/portal/attendance')).toBeUndefined();
  });

  // The staff menu hides an entry whose `feature` is off. If the page behind it had no gate, typing
  // its address would still open it, which is exactly what the audit found.
  it('gates every page the staff menu hides by a module switch', () => {
    const hidden = NAV_SECTIONS.flatMap((s) => s.items)
      .flatMap((i) => [i, ...(i.tabs ?? [])])
      .filter((i) => i.feature?.startsWith('module.'));
    expect(hidden.length).toBeGreaterThan(10);
    for (const item of hidden) {
      expect(switchFor(item.href), `${item.href} is hidden by ${item.feature} but nothing closes it`).toBe(item.feature);
    }
  });

  it('gates every staff page that lives in a switched area, wherever the menu puts it', () => {
    const offMenu = NAV_SECTIONS.flatMap((s) => s.items)
      .flatMap((i) => [i, ...(i.tabs ?? [])])
      .filter((i) => switchFor(i.href) && i.feature !== switchFor(i.href));
    expect(offMenu.map((i) => i.href)).toEqual([]);
  });

  it('leaves a switched-off module out of the parent menu and home screen', () => {
    const all = Object.fromEntries(Object.values(SWITCHED_AREAS).map((a) => [a.feature, true]));
    expect(portalPagesFor(all)).toEqual(PORTAL_PAGES);
    const noTransport = portalPagesFor({ ...all, 'module.transport': false }).map((p) => p.href);
    expect(noTransport).not.toContain('/portal/transport');
    expect(noTransport).toContain('/portal/homework');
    expect(noTransport).toHaveLength(PORTAL_PAGES.length - 1);
    const neither = portalPagesFor({ ...all, 'module.homework': false, 'module.transport': false }).map((p) => p.href);
    expect(neither).not.toContain('/portal/transport');
    expect(neither).not.toContain('/portal/homework');
    expect(neither).toContain('/portal/fees');
    const noFees = portalPagesFor({ ...all, 'module.fees': false }).map((p) => p.href);
    expect(noFees).not.toContain('/portal/fees');
  });

  // A new folder under a portal that reads a module's tables must be added to SWITCHED_AREAS.
  it('has no homework or transport folder in a portal that is not a switched area', () => {
    for (const portal of ['portal', 'student']) {
      const folders = readdirSync(path.join(APP, portal), { withFileTypes: true })
        .filter((e) => e.isDirectory() && /homework|transport/.test(e.name))
        .map((e) => `/${portal}/${e.name}`);
      for (const folder of folders) expect(Object.keys(SWITCHED_AREAS), `${folder} is not gated`).toContain(folder);
    }
  });
});
