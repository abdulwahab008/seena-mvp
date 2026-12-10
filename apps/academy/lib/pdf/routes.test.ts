// @vitest-environment node
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import nextConfig from '../../next.config.mjs';
import { PDF_ROUTES, PDF_RUNTIME_FILES, pdfRouteGlob } from '../../pdf-routes.mjs';

// The PDF browser is about 66 MB. It used to be shipped with every route in the app; now it goes
// only with the routes that can print (pdf-routes.mjs). This test works that list out again from
// the code, so that a new screen which prints a PDF cannot ship without its browser, its font and
// a time limit.
const ROOT = join(__dirname, '..', '..');
const RENDERER = join(ROOT, 'lib', 'pdf', 'render.ts');

function filesUnder(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== 'node_modules' && !name.startsWith('.')) filesUnder(path, out);
    } else out.push(path);
  }
  return out;
}

function resolveModule(base: string): string | null {
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}.mjs`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/** The app's own files a file imports: static imports, re-exports and import() calls, but not `import type`. */
function importsOf(file: string): string[] {
  const source = readFileSync(file, 'utf8');
  const specifiers = new Set<string>();
  for (const match of source.matchAll(/(?:import|export)\s+(?:type\s+)?(?:[^'"`;]*?\sfrom\s+)?['"]([^'"]+)['"]/g)) {
    if (!/^(?:import|export)\s+type\s/.test(match[0])) specifiers.add(match[1]!);
  }
  for (const match of source.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g)) specifiers.add(match[1]!);
  const files: string[] = [];
  for (const specifier of specifiers) {
    const base = specifier.startsWith('@/') ? join(ROOT, specifier.slice(2)) : specifier.startsWith('.') ? resolve(dirname(file), specifier) : null;
    const resolved = base && resolveModule(base);
    if (resolved) files.push(resolved);
  }
  return files;
}

const reachesRenderer = (() => {
  const known = new Map<string, boolean>();
  const visit = (file: string, trail: Set<string>): boolean => {
    if (file === RENDERER) return true;
    const cached = known.get(file);
    if (cached !== undefined) return cached;
    if (trail.has(file)) return false;
    trail.add(file);
    const result = importsOf(file).some((dependency) => visit(dependency, trail));
    trail.delete(file);
    // A "no" found while a file further up the trail is still being visited may be a cycle cut
    // short, so only a "yes" or a "no" from the top is remembered.
    if (result || trail.size === 0) known.set(file, result);
    return result;
  };
  return (file: string) => visit(file, new Set());
})();

/** app/(app)/exams/results/page.tsx -> /exams/results */
function routeOf(entry: string): string {
  const parts = relative(join(ROOT, 'app'), entry).split('/').slice(0, -1).filter((part) => !/^\(.*\)$/.test(part));
  return `/${parts.join('/')}`;
}

const entries = filesUnder(join(ROOT, 'app')).filter((file) => /\/(page|route|layout|template|default)\.tsx?$/.test(file));
const printing = entries.filter(reachesRenderer);

describe('the routes that can print a PDF', () => {
  it('are exactly the ones listed in pdf-routes.mjs', () => {
    expect(printing.length).toBeGreaterThan(10);
    expect([...new Set(printing.map(routeOf))].sort()).toEqual([...PDF_ROUTES].sort());
  });

  it('never include a layout, which would put the browser in every page under it', () => {
    expect(printing.filter((file) => /\/(layout|template|default)\.tsx?$/.test(file)).map((file) => relative(ROOT, file))).toEqual([]);
  });

  it('each set their own time limit', () => {
    const without = printing.filter((file) => !/^export const maxDuration = \d+;/m.test(readFileSync(file, 'utf8')));
    expect(without.map((file) => relative(ROOT, file))).toEqual([]);
  });

  it('are the only ones the build ships the browser and the Urdu font with', () => {
    const includes = nextConfig.outputFileTracingIncludes as Record<string, string[]>;
    expect(Object.keys(includes).sort()).toEqual(PDF_ROUTES.map(pdfRouteGlob).sort());
    for (const files of Object.values(includes)) expect(files).toEqual(PDF_RUNTIME_FILES);
    expect(Object.keys(includes).some((pattern) => pattern === '/**' || pattern === '/*' || pattern === '**')).toBe(false);
  });

  it('point at files that exist', () => {
    expect(existsSync(join(ROOT, 'assets', 'fonts', 'NotoNastaliqUrdu-Regular.ttf'))).toBe(true);
    expect(PDF_RUNTIME_FILES).toContain('./assets/fonts/NotoNastaliqUrdu-Regular.ttf');
    expect(PDF_RUNTIME_FILES.some((file: string) => file.includes('@sparticuz+chromium') && file.endsWith('/bin/**'))).toBe(true);
  });

  it('turn a dynamic segment into a wildcard, because [id] means something else to the matcher', () => {
    expect(pdfRouteGlob('/api/challans/[id]/pdf')).toBe('/api/challans/*/pdf');
    expect(pdfRouteGlob('/api/id-cards')).toBe('/api/id-cards');
  });
});
