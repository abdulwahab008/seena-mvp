import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { en, ur } from '@/lib/i18n/messages';
import { PORTAL_GROUPS, PORTAL_HOME, PORTAL_PAGES } from './pages';

const PORTAL_DIR = join(__dirname, '..', '..', 'app', 'portal');
const STUDENT_DIR = join(__dirname, '..', '..', 'app', 'student');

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
  // The one exception draws nothing of its own: /portal only redirects to the home screen.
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

describe('every student page (audit UX-06)', () => {
  // A student reads these pages in the language they choose, like a parent in the portal.
  // The one exception draws nothing of its own: /student only redirects to the timetable.
  it("reads the student's language", () => {
    const untranslated = pageFiles(STUDENT_DIR)
      .filter((path) => path !== join(STUDENT_DIR, 'page.tsx'))
      .filter((path) => !/getLang\(\)/.test(readFileSync(path, 'utf8')))
      .map((path) => path.slice(STUDENT_DIR.length + 1));
    expect(untranslated).toEqual([]);
  });

  it('sets the reading direction and offers the language switch in its frame', () => {
    const layout = readFileSync(join(STUDENT_DIR, 'layout.tsx'), 'utf8');
    expect(layout).toMatch(/dir=\{dirFor\(lang\)\}/);
    expect(layout).toMatch(/<LanguageToggle lang=\{lang\} \/>/);
  });

  it('writes no English sentence straight into a page: its words come from the message table', () => {
    // Text between tags that starts with a capital letter and has a space ("No quizzes yet") is a
    // sentence a reader of Urdu would see in English. Labels such as "GR" or "Join" are caught by
    // the e2e test, which switches a student to Urdu.
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (name.endsWith('.tsx') && !['error.tsx', 'not-found.tsx'].includes(name)) {
          readFileSync(path, 'utf8')
            .split('\n')
            .forEach((line, i) => {
              if (/>\s*[A-Z][a-z]+ [a-z][^<{]*</.test(line) || /^\s+[A-Z][a-z]+ [a-z][^<{]*$/.test(line)) offenders.push(`${path.slice(STUDENT_DIR.length + 1)}:${i + 1}`);
            });
        }
      }
    };
    walk(STUDENT_DIR);
    expect(offenders).toEqual([]);
  });
});

describe('the server actions behind the portal and the student pages (audit UX-06)', () => {
  // What an action sends back is read by a parent or a student, so it is in their language: the
  // action asks for it (getLang) and words its answer from the message table, or it answers with a
  // message key the page words itself (leave). An English sentence typed into one would reach an
  // Urdu reader as it is.
  const actionFiles = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return actionFiles(path);
      return name === 'actions.ts' ? [path] : [];
    });

  it("answer in the reader's language", () => {
    const english = [...actionFiles(PORTAL_DIR), ...actionFiles(STUDENT_DIR)]
      .filter((path) => {
        const text = readFileSync(path, 'utf8');
        return !/getLang\(\)/.test(text) && !/MessageKey/.test(text);
      })
      .map((path) => path.slice(join(__dirname, '..', '..').length + 1));
    expect(english).toEqual([]);
  });

  it('type no English sentence into an answer', () => {
    const typed: string[] = [];
    for (const path of [...actionFiles(PORTAL_DIR), ...actionFiles(STUDENT_DIR)]) {
      readFileSync(path, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (/(?:error|message|detail): ['`"][A-Z][a-z]+ /.test(line)) typed.push(`${path.slice(join(__dirname, '..', '..').length + 1)}:${i + 1}`);
        });
    }
    expect(typed).toEqual([]);
  });
});
