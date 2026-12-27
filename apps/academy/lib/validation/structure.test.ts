import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * ARCH-09: form rules are kept one file per module so that a screen downloads only the rules for
 * its own forms. These checks keep the folder in that shape:
 *  - a rules file may import ./common and ./error-map, never another module's rules (that would
 *    pull the other module's rules into every screen that uses this one, and can form a loop);
 *  - ./common imports no rules file at all;
 *  - every rules file loads the plain wording for limits (./error-map);
 *  - a name is exported by one file only, so an import has one right place to come from.
 */
const DIR = __dirname;
const files = readdirSync(DIR).filter((f) => f.endsWith('.ts') && !f.includes('.test.'));
const rules = files.filter((f) => f !== 'error-map.ts');
const read = (f: string) => readFileSync(join(DIR, f), 'utf8');
const localImports = (text: string) => [...text.matchAll(/^import\s+(?:[^'"]*from\s+)?['"]\.\/([a-z-]+)['"];?$/gm)].map((m) => m[1]);

describe('lib/validation is one file per module', () => {
  it('has the shared file, the wording file and a file per module', () => {
    expect(files).toContain('common.ts');
    expect(files).toContain('error-map.ts');
    expect(rules.length).toBeGreaterThanOrEqual(15);
  });

  it('a rules file imports only ./common and ./error-map from this folder', () => {
    const wrong = rules.flatMap((f) =>
      localImports(read(f))
        .filter((m) => m !== 'error-map' && !(m === 'common' && f !== 'common.ts'))
        .map((m) => `${f} imports ./${m}`),
    );
    expect(wrong).toEqual([]);
  });

  it('every rules file that builds a rule loads the plain wording', () => {
    const missing = rules.filter((f) => /from 'zod'/.test(read(f)) && !localImports(read(f)).includes('error-map'));
    expect(missing).toEqual([]);
  });

  it('no name is exported by two files', () => {
    const seen = new Map<string, string>();
    const twice: string[] = [];
    for (const f of rules) {
      for (const m of read(f).matchAll(/^export (?:const|function|type|interface|enum) ([A-Za-z0-9_]+)/gm)) {
        const name = m[1]!;
        if (seen.has(name)) twice.push(`${name}: ${seen.get(name)} and ${f}`);
        seen.set(name, f);
      }
    }
    expect(twice).toEqual([]);
    expect(seen.size).toBeGreaterThan(700);
  });

  it('there is no single file that re-exports everything', () => {
    expect(files).not.toContain('index.ts');
    expect(rules.filter((f) => /^export \* from/m.test(read(f)))).toEqual([]);
  });
});
