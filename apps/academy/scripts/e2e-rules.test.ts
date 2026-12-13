// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Audit TEST-01: the browser tests wait for what they need, inside one time limit.
//
// They used to wait for the network to go quiet after each page load (630 times), which waited
// for things a test does not need and, after a click inside the app, for nothing at all; and 175
// tests raised their own time limit, up to seven minutes, though the slowest takes about 20 s.

const E2E = path.resolve(__dirname, '..', 'e2e');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return files(full);
    return /\.ts$/.test(name) ? [full] : [];
  });
}

const sources = files(E2E).map((file) => ({ file: path.relative(E2E, file), text: readFileSync(file, 'utf8') }));

/** The one test allowed its own time limit, and longer waits: it times an export against its promise. */
const TIMED_EXPORT = 'async-excel-export.spec.ts';

/** The longest any single wait inside a test may be (the test limit is 60 s, playwright.config.ts). */
const LONGEST_WAIT_MS = 45_000;

describe('browser tests (audit TEST-01)', () => {
  it('finds the tests', () => {
    expect(sources.length).toBeGreaterThan(300);
  });

  it('never wait for the network to go quiet: they wait for the page (pageReady) or for what comes next', () => {
    const offenders = sources.filter((s) => s.text.includes('networkidle')).map((s) => s.file);
    expect(offenders).toEqual([]);
  });

  it('do not set their own time limit, apart from the timed export', () => {
    const offenders = sources.filter((s) => s.file !== TIMED_EXPORT && /test\.setTimeout\(|test\.slow\(|describe\.configure\(\s*\{[^}]*timeout/.test(s.text)).map((s) => s.file);
    expect(offenders).toEqual([]);
  });

  it(`wait at most ${LONGEST_WAIT_MS / 1000} s for any one thing, apart from the timed export`, () => {
    const offenders = sources
      .filter((s) => s.file !== TIMED_EXPORT)
      .flatMap((s) =>
        [...s.text.matchAll(/timeout:\s*([0-9_]+)/g)]
          .filter((m) => Number(m[1]!.replace(/_/g, '')) > LONGEST_WAIT_MS)
          .map((m) => `${s.file}: ${m[0]}`),
      );
    expect(offenders).toEqual([]);
  });

  it('catches the old habits (checked against the patterns the rules look for)', () => {
    expect("await page.waitForLoadState('networkidle');".includes('networkidle')).toBe(true);
    expect(/test\.setTimeout\(/.test('  test.setTimeout(120000);')).toBe(true);
    expect(Number('300_000'.replace(/_/g, '')) > LONGEST_WAIT_MS).toBe(true);
  });
});
