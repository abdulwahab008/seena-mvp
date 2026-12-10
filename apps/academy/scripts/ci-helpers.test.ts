// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { advisoriesReaching, judge } from './audit-deps.mjs';
import { flakyTests, summaryMarkdown } from './report-flaky.mjs';

describe('flaky browser tests are named', () => {
  // The shape Playwright's JSON reporter writes: file › project › (describe) › spec › test › results.
  const report = {
    suites: [
      {
        title: 'fees.spec.ts',
        file: 'fees.spec.ts',
        specs: [
          {
            title: 'a cashier collects a fee',
            file: 'fees.spec.ts',
            line: 12,
            tests: [{ status: 'flaky', results: [{ status: 'failed', retry: 0, error: { message: '\u001b[31mTimeoutError: locator.click\u001b[39m\n  at fees.spec.ts:20' } }, { status: 'passed', retry: 1 }] }],
          },
          { title: 'a receipt prints', file: 'fees.spec.ts', line: 40, tests: [{ status: 'expected', results: [{ status: 'passed', retry: 0 }] }] },
        ],
        suites: [
          {
            title: 'refunds',
            file: 'fees.spec.ts',
            specs: [
              {
                title: 'a refund needs approval',
                file: 'fees.spec.ts',
                line: 60,
                tests: [{ status: 'flaky', results: [{ status: 'timedOut', retry: 0, errors: [{ message: 'Test timeout of 30000ms exceeded.' }] }, { status: 'failed', retry: 1, error: { message: 'second' } }, { status: 'passed', retry: 2 }] }],
              },
            ],
          },
        ],
      },
      { title: 'login.spec.ts', file: 'login.spec.ts', specs: [{ title: 'wrong password', file: 'login.spec.ts', line: 5, tests: [{ status: 'unexpected', results: [{ status: 'failed', retry: 0 }] }] }] },
    ],
  };

  it('lists the tests that failed and then passed, and no others', () => {
    expect(flakyTests(report)).toEqual([
      { file: 'fees.spec.ts', line: 12, title: 'a cashier collects a fee', failures: 1, error: 'TimeoutError: locator.click' },
      { file: 'fees.spec.ts', line: 60, title: 'refunds › a refund needs approval', failures: 2, error: 'Test timeout of 30000ms exceeded.' },
    ]);
  });

  it('writes a table for the run summary, and says so when there is nothing', () => {
    const table = summaryMarkdown(flakyTests(report), 'part 2 of 4');
    expect(table).toContain('(part 2 of 4)');
    expect(table).toContain('| `fees.spec.ts:12` | a cashier collects a fee | 1 | TimeoutError: locator.click |');
    expect(summaryMarkdown([])).toContain('None.');
  });

  it('copes with a report that has no tests', () => {
    expect(flakyTests({})).toEqual([]);
  });
});

describe('dependency advisories', () => {
  const audit = {
    advisories: {
      1: { github_advisory_id: 'GHSA-aaaa', module_name: 'ws', severity: 'high', title: 'ws: memory', patched_versions: '>=8.23.0', findings: [{ version: '8.20.0', paths: ['apps__academy>@supabase/ssr>ws', 'apps__web>thing>ws'] }] },
      2: { github_advisory_id: 'GHSA-bbbb', module_name: 'next', severity: 'critical', title: 'next: rce', patched_versions: '>=15.5.24', findings: [{ version: '15.1.4', paths: ['apps__web>@clerk/nextjs>next'] }] },
      3: { github_advisory_id: 'GHSA-cccc', module_name: 'zod', severity: 'moderate', title: 'zod: slow', patched_versions: '>=4', findings: [{ version: '3.25.76', paths: ['apps__academy>zod'] }] },
      4: { github_advisory_id: 'GHSA-dddd', module_name: 'zod', severity: 'critical', title: 'zod: bad', patched_versions: '>=4', findings: [{ version: '3.25.76', paths: ['apps__academy>zod'] }] },
      // Another package whose name merely starts the same way.
      5: { github_advisory_id: 'GHSA-eeee', module_name: 'x', severity: 'high', title: 'x', patched_versions: '>=2', findings: [{ version: '1.0.0', paths: ['apps__academy_old>x'] }] },
    },
  };

  it('keeps the high and critical ones that reach this app', () => {
    expect(advisoriesReaching(audit, 'apps__academy')).toEqual([
      { id: 'GHSA-aaaa', package: 'ws', severity: 'high', title: 'ws: memory', installed: '8.20.0', fixedIn: '>=8.23.0', via: '@supabase/ssr' },
      { id: 'GHSA-dddd', package: 'zod', severity: 'critical', title: 'zod: bad', installed: '3.25.76', fixedIn: '>=4', via: 'zod' },
    ]);
  });

  const found = advisoriesReaching(audit, 'apps__academy');

  it('fails on an advisory nobody has looked at', () => {
    const result = judge(found, { 'GHSA-aaaa': { package: 'ws', why: 'server side only talks to our own project', review_by: '2027-03-01' } }, '2027-01-15');
    expect(result.ok).toBe(false);
    expect(result.fresh.map((a: { id: string }) => a.id)).toEqual(['GHSA-dddd']);
    expect(result.waived.map((a: { id: string }) => a.id)).toEqual(['GHSA-aaaa']);
  });

  it('passes when every one is accepted and in date, on the last day too', () => {
    const accepted = {
      'GHSA-aaaa': { package: 'ws', why: 'reason', review_by: '2027-03-01' },
      'GHSA-dddd': { package: 'zod', why: 'reason', review_by: '2027-01-15' },
    };
    expect(judge(found, accepted, '2027-01-15').ok).toBe(true);
  });

  it('fails again once the date to look again has passed, or when there is no date', () => {
    const accepted = {
      'GHSA-aaaa': { package: 'ws', why: 'reason', review_by: '2027-01-14' },
      'GHSA-dddd': { package: 'zod', why: 'reason', review_by: '' },
    };
    const result = judge(found, accepted, '2027-01-15');
    expect(result.ok).toBe(false);
    expect(result.overdue.map((a: { id: string }) => a.id)).toEqual(['GHSA-aaaa', 'GHSA-dddd']);
  });

  it('points out accepted entries that no longer apply, without failing', () => {
    const accepted = {
      'GHSA-aaaa': { package: 'ws', why: 'reason', review_by: '2027-03-01' },
      'GHSA-dddd': { package: 'zod', why: 'reason', review_by: '2027-03-01' },
      'GHSA-gone': { package: 'old', why: 'reason', review_by: '2027-03-01' },
    };
    const result = judge(found, accepted, '2027-01-15');
    expect(result.ok).toBe(true);
    expect(result.stale).toEqual(['GHSA-gone']);
  });
});
