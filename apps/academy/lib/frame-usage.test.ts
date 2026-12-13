import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * A page inside the staff frame does not ask the database again for what the frame already has
 * (docs/architecture.md, "One page load"): who is signed in, their role, and the active campuses.
 * It takes them from `frameActor()`, `frameRole()` and `frameCampuses()` in lib/frame.ts.
 *
 * This only covers `page.tsx` files under app/(app). A server action or a route handler has no
 * frame and reads what it needs directly.
 */
const PAGES = path.resolve(__dirname, '..', 'app', '(app)');

function pages(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name);
    if (statSync(file).isDirectory()) pages(file, out);
    else if (name === 'page.tsx') out.push(file);
  }
  return out;
}

const REPEATS: { what: string; pattern: RegExp }[] = [
  { what: 'reads its own role from app_user (use frameRole or frameActor)', pattern: /\.from\('app_user'\)\s*\.select\('app_role'\)\s*\.eq\('user_id'/ },
  { what: 'calls getCurrentActor() (use frameActor)', pattern: /\bgetCurrentActor\(/ },
  {
    what: 'reads the list of active campuses (use frameCampuses)',
    pattern: /\.from\('campus'\)\s*\.select\('(?:id|id, name|id, code, name|id, name, code)'\)\s*\.eq\('status', 'active'\)\s*\.order\('(?:code|name)'\)(?!\s*\.)/,
  },
];

describe('pages inside the staff frame', () => {
  const files = pages(PAGES);

  it('finds the pages', () => {
    expect(files.length).toBeGreaterThan(250);
  });

  it('do not ask again for what the frame already has', () => {
    const found: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const { what, pattern } of REPEATS) {
        if (pattern.test(text)) found.push(`${path.relative(PAGES, file)}: ${what}`);
      }
    }
    expect(found).toEqual([]);
  });
});
