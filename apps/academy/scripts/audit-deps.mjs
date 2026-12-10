#!/usr/bin/env node
// Known security advisories in the packages Academy ships (audit finding TEST-04).
//
//   node scripts/audit-deps.mjs
//
// Asks the package registry (through `pnpm audit`) which advisories apply to the versions in the
// lockfile, keeps the high and critical ones that reach Academy's production packages, and fails
// when one of them is not in scripts/audit-accepted.json.
//
// audit-accepted.json is the list of advisories somebody has read and decided to live with for
// now. Each entry says why and gives a date to look again; after that date the entry no longer
// counts and the check fails until somebody looks. Do not add an entry to make a red build green
// without reading the advisory.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SERIOUS = ['high', 'critical'];

/**
 * The advisories that reach one workspace package.
 *
 * @param {any} audit the JSON printed by `pnpm audit --json`
 * @param {string} importer the package's folder as pnpm names it in a path: `apps__academy`
 */
export function advisoriesReaching(audit, importer) {
  const found = [];
  for (const a of Object.values(audit.advisories ?? {})) {
    if (!SERIOUS.includes(a.severity)) continue;
    const paths = (a.findings ?? []).flatMap((f) => f.paths ?? []).filter((p) => p === importer || p.startsWith(`${importer}>`));
    if (paths.length === 0) continue;
    found.push({
      id: a.github_advisory_id ?? String(a.id),
      package: a.module_name,
      severity: a.severity,
      title: a.title,
      installed: [...new Set((a.findings ?? []).map((f) => f.version))].sort().join(', '),
      fixedIn: a.patched_versions,
      // The direct dependency it comes in through.
      via: [...new Set(paths.map((p) => p.split('>')[1] ?? p))].sort().join(', '),
    });
  }
  return found.sort((x, y) => x.package.localeCompare(y.package) || x.id.localeCompare(y.id));
}

/**
 * @param {ReturnType<typeof advisoriesReaching>} found
 * @param {Record<string, { package: string, why: string, review_by: string }>} accepted
 * @param {string} today YYYY-MM-DD
 */
export function judge(found, accepted, today) {
  const fresh = [];
  const overdue = [];
  const waived = [];
  for (const a of found) {
    const entry = accepted[a.id];
    if (!entry) fresh.push(a);
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.review_by ?? '') || entry.review_by < today) overdue.push({ ...a, ...entry });
    else waived.push({ ...a, ...entry });
  }
  const ids = new Set(found.map((a) => a.id));
  const stale = Object.keys(accepted).filter((id) => !ids.has(id));
  return { fresh, overdue, waived, stale, ok: fresh.length === 0 && overdue.length === 0 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const appRoot = path.resolve(here, '..');
  const repoRoot = path.resolve(appRoot, '..', '..');
  const importer = path.relative(repoRoot, appRoot).split(path.sep).join('__');

  // pnpm exits with 1 when it finds anything at all, so the exit code says nothing here.
  const run = spawnSync('pnpm', ['audit', '--prod', '--json'], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  let audit;
  try {
    audit = JSON.parse(run.stdout);
  } catch {
    console.error('Could not read the answer of `pnpm audit`. Its output was:\n');
    console.error((run.stdout || run.stderr || String(run.error ?? '')).slice(0, 2000));
    process.exit(2);
  }
  if (audit.error) {
    console.error(`pnpm audit failed: ${audit.error.code ?? ''} ${audit.error.message ?? JSON.stringify(audit.error)}`);
    process.exit(2);
  }

  const accepted = JSON.parse(readFileSync(path.join(here, 'audit-accepted.json'), 'utf8'));
  const today = new Date().toISOString().slice(0, 10);
  const result = judge(advisoriesReaching(audit, importer), accepted, today);
  const line = (a) => `  ${a.severity.toUpperCase().padEnd(8)} ${a.package} ${a.installed} (through ${a.via}), fixed in ${a.fixedIn}\n           ${a.id}: ${a.title}`;

  if (result.waived.length > 0) {
    console.log(`Accepted for now (${result.waived.length}):`);
    for (const a of result.waived) console.log(`${line(a)}\n           Accepted until ${a.review_by}: ${a.why}`);
    console.log('');
  }
  if (result.stale.length > 0) {
    console.log(`No longer apply and can be removed from scripts/audit-accepted.json: ${result.stale.join(', ')}\n`);
  }
  if (result.overdue.length > 0) {
    console.error(`Accepted earlier, and the date to look again has passed (${result.overdue.length}):`);
    for (const a of result.overdue) console.error(`${line(a)}\n           Was accepted until ${a.review_by}: ${a.why}`);
    console.error('');
  }
  if (result.fresh.length > 0) {
    console.error(`New high or critical advisories in Academy's production packages (${result.fresh.length}):`);
    for (const a of result.fresh) console.error(line(a));
    console.error('');
  }
  if (!result.ok) {
    console.error('Upgrade the package, or read the advisory and record the decision in apps/academy/scripts/audit-accepted.json (docs/release.md, "Dependency advisories").');
    process.exit(1);
  }
  console.log(`Dependency check passed: no unreviewed high or critical advisory reaches Academy's production packages.`);
}
