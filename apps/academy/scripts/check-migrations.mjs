#!/usr/bin/env node
// Checks the database migrations against the rules in docs/migrations.md.
//
//   node scripts/check-migrations.mjs                    names, dates and contents of new files
//   node scripts/check-migrations.mjs --base origin/main also: nothing merged was edited, and every
//                                                        file this branch adds sorts after main's newest
//
// CI runs the second form. Exits 1 and prints one line per problem when a rule is broken.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RULES_SINCE, checkEdits, checkNames, lintSql, ruledFile, versionOf } from './migration-rules.mjs';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(appRoot, 'supabase', 'migrations');
const args = process.argv.slice(2);
const base = args.includes('--base') ? args[args.indexOf('--base') + 1] : null;

const git = (...a) => execFileSync('git', a, { cwd: appRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
const problems = [];

let existing;
let added;
if (base) {
  const mergeBase = git('merge-base', base, 'HEAD');
  const onBase = new Set(git('ls-tree', '-r', '--name-only', base, '--', dir).split('\n').filter(Boolean).map((f) => path.basename(f)));
  existing = [...onBase].sort();
  added = files.filter((f) => !onBase.has(f));
  // Against the working tree, so an edit that is not committed yet is caught as well.
  const changes = git('diff', '--name-status', '--diff-filter=MDR', mergeBase, '--', dir)
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [status, file] = line.split('\t');
      return { status, file: path.basename(file) };
    });
  problems.push(...checkEdits(changes));
} else {
  existing = files.filter((f) => (versionOf(f) ?? '') <= RULES_SINCE);
  added = files.filter((f) => !existing.includes(f));
}

problems.push(...checkNames({ existing, added, now: new Date() }));

const ruled = files.filter(ruledFile);
for (const file of ruled) {
  for (const f of lintSql(readFileSync(path.join(dir, file), 'utf8'))) problems.push(`${file}:${f.line}: [${f.rule}] ${f.message}`);
}

if (problems.length > 0) {
  console.error(`Migration check: ${problems.length} problem${problems.length === 1 ? '' : 's'}.\n`);
  for (const p of problems) console.error(`  ${p}\n`);
  console.error('The rules, and how to set one aside with a reason, are in apps/academy/docs/migrations.md.');
  process.exit(1);
}
console.log(`Migration check passed: ${files.length} files, ${added.length} new${base ? ` against ${base}` : ''}, ${ruled.length} held to the content rules.`);
