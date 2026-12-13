// The rules a new database migration has to meet (audit findings PLAT-03, DB-06, DB-07).
//
// Pure functions, no file or git access: scripts/check-migrations.mjs reads the files and calls
// these, and scripts/migration-rules.test.ts tests them. docs/migrations.md explains each rule
// to the person who has to follow it.
//
// Plain JavaScript so that `node scripts/check-migrations.mjs` runs with nothing compiled.

/**
 * The newest migration when these rules were introduced. Files at or before it were written
 * without the rules and are not held to them (they are still not allowed to change).
 */
export const RULES_SINCE = '20270112030000';

/** How far past "now" (or past the newest existing file, while that is itself in the future) a new name may be. */
const DAY_MS = 86_400_000;

const NAME = /^(\d{14})_([a-z0-9]+(?:_[a-z0-9]+)*)\.sql$/;

/** The version (the digits before the first underscore), whatever its length. Null when there are none. */
export function versionOf(file) {
  const m = /^(\d+)_/.exec(file);
  return m ? m[1] : null;
}

/** A 14-digit version as the UTC time it names, or null when it is not a real date and time. */
export function versionDate(version) {
  if (!/^\d{14}$/.test(version)) return null;
  const [y, mo, d, h, mi, s] = [0, 4, 6, 8, 10, 12].map((at, i) => Number(version.slice(at, at + (i === 0 ? 4 : 2))));
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  const same = date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d && date.getUTCHours() === h && date.getUTCMinutes() === mi && date.getUTCSeconds() === s;
  return same ? date : null;
}

/**
 * Names and order.
 *
 * @param {{ existing: string[], added: string[], now: Date }} input
 *   `existing`: the migration files on the branch this change will be merged into.
 *   `added`: the files this change adds.
 * @returns {string[]} one sentence per problem; empty when there are none.
 */
export function checkNames({ existing, added, now }) {
  const problems = [];

  // The database keeps one record per version, so two files cannot share one.
  const seen = new Map();
  for (const file of [...existing, ...added]) {
    const v = versionOf(file);
    if (v === null) continue;
    if (seen.has(v)) problems.push(`${file}: has the same version as ${seen.get(v)}. Every migration needs its own.`);
    else seen.set(v, file);
  }

  // Files are applied in name order, so "after the newest" is a comparison of names. The files
  // being added are taken in that order too, each one against everything before it.
  const versions = existing.map(versionOf).filter((v) => v !== null);
  let newest = [...versions].sort().at(-1) ?? '';
  let newestTime = Math.max(0, ...versions.map((v) => versionDate(v)?.getTime() ?? 0));

  for (const file of [...added].sort()) {
    const version = versionOf(file);
    if (version !== null && version <= RULES_SINCE) {
      // Written before the rules: not judged, but it still counts as the newest file so far. A
      // branch that carries such files and adds one more is measured from them, not from the
      // target branch alone.
      if (version > newest) newest = version;
      newestTime = Math.max(newestTime, versionDate(version)?.getTime() ?? 0);
      continue;
    }
    const m = NAME.exec(file);
    if (!m) {
      problems.push(`${file}: name it <14 digits>_<lower_case_words>.sql, for example 20270113091500_add_receipt_note.sql.`);
      continue;
    }
    const date = versionDate(m[1]);
    if (!date) {
      problems.push(`${file}: ${m[1]} is not a real date and time (YYYYMMDDHHMMSS, in UTC).`);
      continue;
    }
    if (newest && m[1] <= newest) {
      problems.push(`${file}: sorts before ${newest}, the newest migration already on the target branch. It would be applied out of order, or refused. Rename it to sort after ${newest}.`);
    }
    if (date.getTime() > Math.max(now.getTime(), newestTime) + DAY_MS) {
      problems.push(`${file}: is dated ${date.toISOString().slice(0, 10)}, more than a day ahead. Use the current UTC time (or, while the newest file is itself dated ahead, the next free time after it).`);
    } else {
      if (m[1] > newest) newest = m[1];
      newestTime = Math.max(newestTime, date.getTime());
    }
  }
  return problems;
}

/**
 * A migration that has been merged is never changed: a database that already ran it would not run
 * it again, and one built from scratch would end up different.
 *
 * @param {{ status: string, file: string }[]} changes  entries of `git diff --name-status` for the migrations folder
 */
export function checkEdits(changes) {
  const words = { M: 'changed', D: 'deleted', R: 'renamed' };
  return changes
    .filter((c) => c.status[0] in words)
    .map((c) => `${c.file}: was ${words[c.status[0]]}. A merged migration is never edited; write a new migration that makes the change.`);
}

// ── what a migration does ────────────────────────────────────────────────────────────────────

export const SQL_RULES = {
  'lock-timeout': 'Changes a table that already exists without a lock time limit. Add `set lock_timeout = \'5s\';` at the top, so that a busy table makes the migration fail and be retried instead of making the whole school wait behind it.',
  'index-concurrently': 'Creates an index on a table that already exists. A plain `create index` blocks every write to the table while it is built. Use `create index concurrently`, alone in a migration file of its own: the tool that applies migrations refuses it after any other statement, a `set` included.',
  'not-null-column': 'Adds a NOT NULL column with no default to a table that already exists. It fails as soon as the table has a row. Add it with a default, or add it nullable, fill it, then set NOT NULL in a later migration.',
  'constraint-not-valid': 'Adds a constraint to a table that already exists and checks every row while holding the lock that stops all reads and writes. Add it `not valid` in this migration and run `alter table ... validate constraint ...` in the next migration file: a file is one transaction, so validating in the same file keeps that lock until the check is done.',
  destructive: 'Drops or renames a table or column, or changes a column\'s type. The version of the app that is live while this runs may still use it. Remove the use first, release, and drop in a later migration.',
  'enum-value-alone': 'Adds a value to a type and does other work in the same file. A new value cannot be used in the migration that adds it. Put `alter type ... add value` in a file of its own.',
};

const ALLOW = /^[ \t]*--[ \t]*migration-check:[ \t]*allow[ \t]+([a-z-]+(?:[ \t]*,[ \t]*[a-z-]+)*)[ \t]*:[ \t]*(\S.*)$/gim;

/** The rules a file's author has set aside, each with the reason they gave. */
export function allowedRules(sql) {
  const allowed = new Map();
  for (const m of sql.matchAll(ALLOW)) for (const rule of m[1].split(',')) allowed.set(rule.trim().toLowerCase(), m[2].trim());
  return allowed;
}

/** Comments, strings and function bodies blanked out, every newline kept, so offsets still give line numbers. */
export function codeOnly(sql) {
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  const n = sql.length;
  let out = '';
  let i = 0;
  while (i < n) {
    let end = -1;
    if (sql.startsWith('--', i)) {
      end = sql.indexOf('\n', i);
      end = end === -1 ? n : end;
    } else if (sql.startsWith('/*', i)) {
      end = sql.indexOf('*/', i + 2);
      end = end === -1 ? n : end + 2;
    } else if (sql[i] === "'") {
      end = i + 1;
      while (end < n) {
        if (sql[end] !== "'") end += 1;
        else if (sql[end + 1] === "'") end += 2; // a doubled quote inside the string
        else break;
      }
      end = Math.min(end + 1, n);
    } else if (sql[i] === '$') {
      const tag = /^\$(?:[A-Za-z_]\w*)?\$/.exec(sql.slice(i, i + 80));
      if (tag) {
        end = sql.indexOf(tag[0], i + tag[0].length);
        end = end === -1 ? n : end + tag[0].length;
      }
    }
    if (end === -1) {
      out += sql[i];
      i += 1;
    } else {
      out += blank(sql.slice(i, end));
      i = end;
    }
  }
  return out;
}

const ident = String.raw`(?:"[^"]+"|[a-z_][\w$]*)`;
const table = String.raw`(?:${ident}\.)?(${ident})`;
const bare = (name) => name.replace(/"/g, '').toLowerCase();

/**
 * @param {string} sql the text of one migration file
 * @returns {{ rule: string, line: number, message: string }[]}
 */
export function lintSql(sql) {
  const allowed = allowedRules(sql);
  const code = codeOnly(sql);
  const lower = code.toLowerCase();
  const findings = [];
  const lineAt = (offset) => code.slice(0, offset).split('\n').length;
  const add = (rule, offset) => {
    if (!allowed.has(rule)) findings.push({ rule, line: lineAt(offset), message: SQL_RULES[rule] });
  };

  // Tables this file creates are empty and unused: nothing below applies to them.
  const created = new Set([...lower.matchAll(new RegExp(String.raw`\bcreate\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?${table}`, 'g'))].map((m) => bare(m[1])));
  const existingTable = (name) => !created.has(bare(name));

  // Statements, each with the offset it starts at.
  const statements = [];
  let start = 0;
  for (const part of lower.split(';')) {
    const lead = part.length - part.trimStart().length;
    if (part.trim()) statements.push({ text: part.trim(), offset: start + lead });
    start += part.length + 1;
  }

  let touchesExisting = null;
  // Tables given a constraint as `not valid` here: validating it in the same file defeats the point.
  const addedNotValid = new Set();
  for (const { text, offset } of statements) {
    const alter = new RegExp(String.raw`^alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?${table}`).exec(text);
    if (alter && existingTable(alter[1])) {
      touchesExisting ??= offset;
      // Row rules and triggers are changed by `alter table` too, and take no long lock on the data.
      if (/\badd\s+column\b/.test(text) && /\bnot\s+null\b/.test(text) && !/\bdefault\b/.test(text) && !/\bgenerated\b/.test(text)) add('not-null-column', offset);
      if (/\badd\s+(?:constraint\s+\S+\s+)?(?:check\b|foreign\s+key\b)/.test(text)) {
        if (!/\bnot\s+valid\b/.test(text)) add('constraint-not-valid', offset);
        else addedNotValid.add(bare(alter[1]));
      }
      if (/\bvalidate\s+constraint\b/.test(text) && addedNotValid.has(bare(alter[1]))) add('constraint-not-valid', offset);
      if (/\bdrop\s+column\b/.test(text) || /\brename\s+(?:column\b|to\b)/.test(text) || /\balter\s+column\s+\S+\s+(?:set\s+data\s+)?type\b/.test(text)) add('destructive', offset);
    }
    const index = new RegExp(String.raw`^create\s+(?:unique\s+)?index\s+(concurrently\s+)?(?:if\s+not\s+exists\s+)?(?:${ident}\s+)?on\s+(?:only\s+)?${table}`).exec(text);
    if (index && existingTable(index[2])) {
      if (!index[1]) {
        touchesExisting ??= offset;
        add('index-concurrently', offset);
      } else if (statements.length > 1) {
        // Built without blocking writes, but only when it is the one statement in its file.
        add('index-concurrently', offset);
      }
    }
    const drop = new RegExp(String.raw`^drop\s+table\s+(?:if\s+exists\s+)?${table}`).exec(text);
    if (drop && existingTable(drop[1])) {
      touchesExisting ??= offset;
      add('destructive', offset);
    }
  }

  if (touchesExisting !== null && !/\bset\s+(?:local\s+|session\s+)?lock_timeout\b/.test(lower)) add('lock-timeout', touchesExisting);

  const addsValue = statements.filter((s) => /^alter\s+type\s+\S+\s+add\s+value\b/.test(s.text));
  if (addsValue.length > 0 && addsValue.length < statements.filter((s) => !/^set\s/.test(s.text)).length) add('enum-value-alone', addsValue[0].offset);

  return findings;
}

/** Whether a file is held to the rules above: only files written after they were introduced. */
export function ruledFile(file) {
  const v = versionOf(file);
  return v !== null && v > RULES_SINCE;
}
