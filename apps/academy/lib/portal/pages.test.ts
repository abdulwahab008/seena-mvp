import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { en, ur } from '@/lib/i18n/messages';
import { PORTAL_GROUPS, PORTAL_HOME, PORTAL_PAGES } from './pages';

const PORTAL_DIR = join(__dirname, '..', '..', 'app', 'portal');

/** Every page file under the portal folder. */
function pageFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return pageFiles(path);
    return name === 'page.tsx' ? [path] : [];
  });
}

describe('the list of portal pages', () => {
  it('names every page folder, so a new page cannot be left out of the menu and the home screen', () => {
    const folders = readdirSync(PORTAL_DIR)
      .filter((name) => statSync(join(PORTAL_DIR, name)).isDirectory())
      .map((name) => `/portal/${name}`)
      .filter((href) => href !== PORTAL_HOME)
      .sort();
    expect(PORTAL_PAGES.map((p) => p.href).sort()).toEqual(folders);
  });

  it('lists each page once', () => {
    const hrefs = PORTAL_PAGES.map((p) => p.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it('has a name and a one-line hint for every page, in English and in Urdu', () => {
    for (const page of PORTAL_PAGES) {
      for (const key of [page.label, page.hint]) {
        expect(en[key], key).toBeTruthy();
        expect(ur[key], key).toBeTruthy();
      }
    }
  });

  it('puts every page in a group the home screen draws, and leaves no group empty', () => {
    const groups = PORTAL_GROUPS.map((g) => g.id);
    for (const page of PORTAL_PAGES) expect(groups, page.href).toContain(page.group);
    for (const group of groups) expect(PORTAL_PAGES.some((p) => p.group === group), group).toBe(true);
  });

  it("keeps the phone's menu short: Home plus at most four pages, the rest under More", () => {
    const primary = PORTAL_PAGES.filter((p) => p.primary);
    expect(primary.length).toBeGreaterThan(0);
    expect(primary.length).toBeLessThanOrEqual(4);
  });
});

describe('every portal page', () => {
  // A page that never asks for the parent's language is a page that shows English to an Urdu reader.
  // The two exceptions draw nothing of their own: one only redirects, one hands over to a shared screen
  // (and passes the language on).
  it("reads the parent's language", () => {
    const untranslated = pageFiles(PORTAL_DIR)
      .filter((path) => path !== join(PORTAL_DIR, 'page.tsx'))
      .filter((path) => !/getLang\(\)/.test(readFileSync(path, 'utf8')))
      .map((path) => path.slice(PORTAL_DIR.length + 1));
    expect(untranslated).toEqual([]);
  });

  it('has no direction-specific spacing, which would sit on the wrong side in Urdu', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (name.endsWith('.tsx') && /className=[^>]*[\s"'`](?:-?m[lr]-|-?p[lr]-|text-left\b|text-right\b|border-[lr]\b|rounded-[lr]\b)/.test(readFileSync(path, 'utf8'))) offenders.push(path.slice(PORTAL_DIR.length + 1));
      }
    };
    walk(PORTAL_DIR);
    expect(offenders).toEqual([]);
  });
});
