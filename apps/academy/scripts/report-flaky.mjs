#!/usr/bin/env node
// Says out loud which browser tests only passed on a retry (audit finding TEST-01).
//
//   node scripts/report-flaky.mjs [playwright-results.json]
//
// In CI a failed browser test is tried again, twice. A test that fails and then passes is reported
// by Playwright as "flaky" and the run is green, so nobody hears about it. This reads the JSON
// report of the run and lists those tests: as warnings on the workflow run, and as a table in the
// run's summary. It never fails the run; it makes the retries visible.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * @param {any} report Playwright's JSON report
 * @returns {{ file: string, line: number, title: string, failures: number, error: string }[]}
 */
export function flakyTests(report) {
  const found = [];
  const walk = (suite, parents) => {
    // The first suites are the file, then the project; a `describe` adds its title.
    const titles = suite.title && suite.title !== suite.file ? [...parents, suite.title] : parents;
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        if (test.status !== 'flaky') continue;
        const failed = (test.results ?? []).filter((r) => r.status !== 'passed' && r.status !== 'skipped');
        const message = failed[0]?.error?.message ?? failed[0]?.errors?.[0]?.message ?? '';
        found.push({
          file: spec.file ?? suite.file ?? '',
          line: spec.line ?? 0,
          title: [...titles, spec.title].join(' › '),
          failures: failed.length,
          // The first line, without terminal colour codes.
          error: message.replace(/\u001b\[[0-9;]*m/g, '').split('\n')[0].trim().slice(0, 200),
        });
      }
    }
    for (const child of suite.suites ?? []) walk(child, titles);
  };
  for (const suite of report.suites ?? []) walk(suite, []);
  return found.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

/** The table for the run's summary page. */
export function summaryMarkdown(flaky, label = '') {
  const heading = `### Browser tests that only passed on a retry${label ? ` (${label})` : ''}`;
  if (flaky.length === 0) return `${heading}\n\nNone.\n`;
  const cell = (s) => String(s).replace(/\|/g, '\\|');
  const rows = flaky.map((t) => `| \`${cell(t.file)}:${t.line}\` | ${cell(t.title)} | ${t.failures} | ${cell(t.error)} |`);
  return [
    heading,
    '',
    `${flaky.length} test${flaky.length === 1 ? '' : 's'} failed at least once and then passed. A flaky test is a real defect, in the test or in the app; fix it or it will fail a release at the worst moment.`,
    '',
    '| Test | Name | Failed attempts | First error |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2] ?? 'playwright-results.json';
  if (!existsSync(file)) {
    // The run may have stopped before the report was written; that failure is reported elsewhere.
    console.log(`No report at ${file}; nothing to say about retries.`);
    process.exit(0);
  }
  const flaky = flakyTests(JSON.parse(readFileSync(file, 'utf8')));
  const label = process.env.FLAKY_LABEL ?? '';
  for (const t of flaky) {
    // A workflow command: GitHub shows it as a warning on the run and beside the line in the pull request.
    console.log(`::warning file=apps/academy/e2e/${t.file},line=${t.line},title=Flaky browser test::${t.title} failed ${t.failures} time${t.failures === 1 ? '' : 's'} before it passed. ${t.error}`);
  }
  console.log(flaky.length === 0 ? 'No browser test needed a retry.' : `${flaky.length} browser test${flaky.length === 1 ? '' : 's'} only passed on a retry.`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summaryMarkdown(flaky, label)}\n`);
}
