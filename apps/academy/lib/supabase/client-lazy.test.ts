import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * ARCH-09: the Supabase browser client is about 62 kB compressed. A client
 * component that imports it at the top adds that to the page's first download,
 * although no screen needs it before the page is showing. Client components
 * load it through `loadSupabaseBrowser()` (lib/supabase/client-lazy.ts), which
 * fetches it afterwards. This test fails when a file imports it directly.
 */
const ROOT = join(__dirname, '..', '..');
const ALLOWED = new Set(['lib/supabase/client.ts', 'lib/supabase/client-lazy.ts', 'lib/supabase/client-lazy.test.ts']);

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

describe('the browser client is loaded on demand', () => {
  const files = ['app', 'components', 'lib'].flatMap((d) => sourceFiles(join(ROOT, d)));

  it('finds the source files', () => {
    expect(files.length).toBeGreaterThan(500);
  });

  it('no file imports lib/supabase/client at the top', () => {
    const direct = /from\s+['"](?:@\/lib\/supabase\/client|(?:\.\.?\/)+(?:lib\/)?supabase\/client|\.\/client)['"]/;
    const offenders = files
      .map((f) => relative(ROOT, f).split('\\').join('/'))
      .filter((rel) => !ALLOWED.has(rel))
      .filter((rel) => {
        const text = readFileSync(join(ROOT, rel), 'utf8');
        if (!direct.test(text)) return false;
        // `./client` only counts inside lib/supabase.
        if (!rel.startsWith('lib/supabase/') && !/supabase\/client['"]/.test(text)) return false;
        return true;
      });
    expect(offenders, 'use loadSupabaseBrowser() from lib/supabase/client-lazy').toEqual([]);
  });

  it('the on-demand loader itself uses a dynamic import', () => {
    const text = readFileSync(join(ROOT, 'lib/supabase/client-lazy.ts'), 'utf8');
    expect(text).toMatch(/await import\('\.\/client'\)/);
    expect(text).not.toMatch(/^import .*['"]\.\/client['"]/m);
  });
});
