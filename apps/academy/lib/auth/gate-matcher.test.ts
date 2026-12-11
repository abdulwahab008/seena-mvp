import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Next.js needs the matcher written out in middleware.ts itself, so the test reads it from there.
function gateMatcher(): RegExp {
  const source = readFileSync(join(process.cwd(), 'middleware.ts'), 'utf8');
  const literal = source.match(/matcher: \['(.+)'\]/)?.[1];
  if (!literal) throw new Error('middleware.ts no longer has a one-line matcher');
  return new RegExp(`^${literal.replace(/\\\\/g, '\\')}$`);
}

describe('the gate matcher', () => {
  const gate = gateMatcher();
  const gated = (path: string) => gate.test(path);

  it('lets the files the app ships through without a session', () => {
    for (const path of ['/_next/static/chunks/main.js', '/_next/image', '/favicon.ico', '/icon.svg', '/apple-icon.png', '/icons/icon-192.png']) {
      expect(gated(path), path).toBe(false);
    }
  });

  it('gates every other path, whatever it ends in', () => {
    for (const path of [
      '/dashboard',
      '/students/7c9e6679-7425-40de-944b-e07fc1f90ae7',
      '/students/anything.png',
      '/api/reports/exports/x.jpg',
      '/api/census-returns/abc/download.svg',
      '/portal/fees.webp',
      '/fees/icon.svg',
      '/x/apple-icon.png',
      '/iconsfoo',
      '/',
    ]) {
      expect(gated(path), path).toBe(true);
    }
  });
});
