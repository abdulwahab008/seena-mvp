#!/usr/bin/env node
// Keeps lib/database.types.ts in step with the database (audit finding TEST-04).
//
//   pnpm db:types          bring the file up to date with the local database
//   pnpm check:db-types    only compare; exits 1 and lists every difference (CI runs this)
//
// Both need the local stack running with every migration applied (`pnpm db:start`).
// `--from <file>` reads types the generator already wrote, instead of running it.
//
// The file is not simply overwritten with what the generator prints, because part of it is kept
// by hand: the generator cannot know that a database function accepts NULL for an argument, or may
// return NULL, so those are written `string | null` by hand and the code relies on them. Updating
// keeps the text of everything whose columns or arguments did not change, takes the generator's
// text for what is new or changed, and drops what is gone (scripts/db-types-shape.mjs).
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareShapes, mergeTypes, shapeOf } from './db-types-shape.mjs';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(appRoot, 'lib', 'database.types.ts');
const args = process.argv.slice(2);
const check = args.includes('--check');
const from = args.includes('--from') ? args[args.indexOf('--from') + 1] : null;

function generate() {
  if (from) return readFileSync(from, 'utf8');
  const run = spawnSync('supabase', ['gen', 'types', 'typescript', '--local'], { cwd: appRoot, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (run.error || run.status !== 0) {
    console.error('Could not generate types from the local database. Is the local stack running (`pnpm db:start`)?\n');
    console.error((run.stderr || String(run.error ?? '')).trim().slice(0, 2000));
    process.exit(2);
  }
  return run.stdout;
}

// The command line tool may print a notice or two before the file.
const printed = generate();
const start = printed.indexOf('export type Json');
if (start === -1) {
  console.error('The generator did not print a types file.');
  process.exit(2);
}
const generated = printed.slice(start);
const committed = readFileSync(target, 'utf8');

if (check) {
  const problems = compareShapes(shapeOf(generated), shapeOf(committed));
  if (problems.length > 0) {
    console.error(`lib/database.types.ts does not match the database: ${problems.length} difference${problems.length === 1 ? '' : 's'}.\n`);
    for (const p of problems) console.error(`  ${p}`);
    console.error('\nRun `pnpm db:types` in apps/academy with the local stack running, look at the change, and commit it.');
    process.exit(1);
  }
  console.log('lib/database.types.ts matches the database: the same tables, columns, foreign keys, functions, arguments and enum values.');
  process.exit(0);
}

const { text, changes } = mergeTypes(generated, committed);
// The update must leave nothing for the check to complain about.
const left = compareShapes(shapeOf(generated), shapeOf(text));
if (left.length > 0) {
  console.error('The update could not bring the file in line with the database; nothing was written.\n');
  for (const p of left) console.error(`  ${p}`);
  process.exit(1);
}
if (text === committed) {
  console.log('lib/database.types.ts is already up to date.');
  process.exit(0);
}
writeFileSync(target, text);
for (const c of changes) console.log(`  ${c}`);
console.log(`\nlib/database.types.ts updated (${changes.length} change${changes.length === 1 ? '' : 's'}). Run \`pnpm typecheck\`: where a function's arguments changed, its hand-written "| null" has to be put back.`);
