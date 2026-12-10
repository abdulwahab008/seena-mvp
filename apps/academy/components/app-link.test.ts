// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
// Everything a signed-in user sees. The public pages are deliberately not listed.
const SIGNED_IN_AREAS = ['app/(app)', 'app/portal', 'app/student', 'app/platform', 'components/screens'];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe('links in the signed-in areas', () => {
  it('use components/app-link, so that a page view costs one sign-in check and not one per link', () => {
    const offenders = SIGNED_IN_AREAS.flatMap((area) => sourceFiles(join(ROOT, area)))
      .filter((file) => /from ['"]next\/link['"]/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(ROOT, file));
    expect(offenders).toEqual([]);
  });
});
