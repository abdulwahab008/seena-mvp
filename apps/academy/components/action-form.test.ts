import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * <ActionForm> and <SpecForm> do not refresh the page after a save: the save does it, by calling
 * revalidatePath for the page it was sent from, and the fresh page comes back in the same answer
 * (docs/architecture.md, "One save, one call; one list, one read"). So every screen that uses one
 * of the two forms must hand it actions from a file that refreshes that screen's own page.
 */
const ROOT = path.resolve(__dirname, '..');

function tsxFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name);
    if (statSync(file).isDirectory()) tsxFiles(file, out);
    else if (name.endsWith('.tsx')) out.push(file);
  }
  return out;
}

const routeOf = (file: string) =>
  '/' +
  path
    .relative(path.join(ROOT, 'app'), path.dirname(file))
    .split(path.sep)
    .filter((part) => part && !/^\(.*\)$/.test(part))
    .join('/');

describe('forms that leave the refresh to the save', () => {
  it('every screen using ActionForm or SpecForm takes its actions from a file that refreshes that screen', () => {
    const missing: string[] = [];
    for (const file of tsxFiles(path.join(ROOT, 'app'))) {
      const text = readFileSync(file, 'utf8');
      if (!/<(ActionForm|SpecForm)\b/.test(text)) continue;
      const route = routeOf(file);
      // /students/[id] is refreshed by '/students/[id]' (the pattern) or by `/students/${id}` (one page of it).
      const page = new RegExp('^' + route.replace(/\[[^\]]+\]/g, '(\\[[^\\]]+\\]|[^/]+)') + '$');
      const refreshed = [...text.matchAll(/from '([^']*actions[^']*)'/g)].some((found) => {
        const spec = found[1] ?? '';
        const base = spec.startsWith('@/') ? path.join(ROOT, spec.slice(2)) : path.resolve(path.dirname(file), spec);
        const target = [`${base}.ts`, `${base}.tsx`].find((candidate) => existsSync(candidate));
        if (!target) return false;
        const paths = [...readFileSync(target, 'utf8').matchAll(/revalidatePath\(\s*(['"`])((?:(?!\1).)+)\1/g)].map((m) => (m[2] ?? '').replace(/\$\{[^}]+\}/g, 'x'));
        return paths.some((p) => page.test(p));
      });
      if (!refreshed) missing.push(`${path.relative(ROOT, file)} (page ${route})`);
    }
    expect(missing, "the action must call revalidatePath for the page the form is on, e.g. revalidatePath('/hostel/blocks/[blockId]', 'page')").toEqual([]);
  });
});
