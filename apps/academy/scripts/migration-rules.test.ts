// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { RULES_SINCE, SQL_RULES, allowedRules, checkEdits, checkNames, codeOnly, lintSql, ruledFile, versionDate, versionOf } from './migration-rules.mjs';

// The rules a new migration has to meet (audit PLAT-03, DB-06, DB-07). docs/migrations.md is the
// guide for people; these tests are the definition.

const NEWEST = '20270112030000_audit_storekeeper_and_warden.sql';
const now = new Date('2026-12-10T12:00:00Z');
const rulesOf = (sql: string) => lintSql(sql).map((f) => f.rule);

describe('migration names and order', () => {
  it('reads the version and the time it names', () => {
    expect(versionOf('20270113091500_add_receipt_note.sql')).toBe('20270113091500');
    expect(versionOf('readme.sql')).toBeNull();
    expect(versionDate('20270113091500')?.toISOString()).toBe('2027-01-13T09:15:00.000Z');
    expect(versionDate('20270230000000')).toBeNull(); // 30 February
    expect(versionDate('20270113246000')).toBeNull(); // 24:60
    expect(versionDate('202608031300100')).toBeNull(); // 15 digits
  });

  it('accepts a new file that sorts after the newest and is not dated ahead', () => {
    expect(checkNames({ existing: [NEWEST], added: ['20270112040000_payment_signing_keys.sql'], now })).toEqual([]);
  });

  it('refuses a file that would be applied before one that is already merged', () => {
    const problems = checkNames({ existing: [NEWEST, '20270113000000_newer_on_main.sql'], added: ['20270112050000_mine.sql'], now });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('sorts before 20270113000000');
  });

  it('refuses a name that is not 14 digits and lower-case words', () => {
    for (const bad of ['202701120400000_fifteen_digits.sql', '20270112040000-dashes.sql', '20270112040000_Capitals.sql', '20270112040000_.sql']) {
      expect(checkNames({ existing: [NEWEST], added: [bad], now }), bad).toHaveLength(1);
    }
  });

  it('refuses a date that does not exist', () => {
    expect(checkNames({ existing: [NEWEST], added: ['20270230000000_never.sql'], now })[0]).toContain('not a real date');
  });

  it('refuses two files with one version', () => {
    const problems = checkNames({ existing: [NEWEST], added: ['20270112040000_one.sql', '20270112040000_two.sql'], now });
    expect(problems.some((p) => p.includes('same version'))).toBe(true);
  });

  it('lets names continue past today only while the newest file is itself dated ahead', () => {
    // Today the newest file is dated a month ahead: the next one continues from it, by up to a day.
    expect(checkNames({ existing: [NEWEST], added: ['20270113020000_next.sql'], now })).toEqual([]);
    expect(checkNames({ existing: [NEWEST], added: ['20270301000000_far.sql'], now })[0]).toContain('more than a day ahead');
  });

  it('measures "ahead" from the branch\'s own earlier files too, not only from the target branch', () => {
    // The target branch stops at the 7th; this branch already carries files up to the 12th that
    // were written before the rules. One more, dated the 13th, follows the newest of those.
    const onMain = ['20270107000100_fill_adds_missing_teachers.sql'];
    const added = ['20270108010000_audit_security_guard.sql', NEWEST, '20270113010000_audit_webhook_txn_index.sql', '20270113040000_audit_webhooks_validate.sql'];
    expect(checkNames({ existing: onMain, added, now })).toEqual([]);
    // Without those earlier files the same name is too far ahead of the target branch.
    expect(checkNames({ existing: onMain, added: ['20270113010000_audit_webhook_txn_index.sql'], now })[0]).toContain('more than a day ahead');
    // Once the calendar has passed the newest file, names carry the real time.
    const later = new Date('2027-03-01T10:00:00Z');
    expect(checkNames({ existing: [NEWEST], added: ['20270301093000_real_time.sql'], now: later })).toEqual([]);
    expect(checkNames({ existing: [NEWEST], added: ['20270401000000_ahead.sql'], now: later })[0]).toContain('more than a day ahead');
  });

  it('does not hold files written before the rules to them', () => {
    // This branch's own earlier files interleave with main's; they are named as they were.
    expect(checkNames({ existing: ['20270107000100_fill_adds_missing_teachers.sql'], added: ['20270105010000_audit_circular_tax_template_views.sql', NEWEST], now })).toEqual([]);
    expect(ruledFile(NEWEST)).toBe(false);
    expect(ruledFile('202608031300100_enrolment_fee_plan_system_context.sql')).toBe(false);
    expect(ruledFile('20270112040000_next.sql')).toBe(true);
    expect(NEWEST.startsWith(RULES_SINCE)).toBe(true);
  });

  it('refuses any change to a merged migration', () => {
    const problems = checkEdits([
      { status: 'M', file: '20260729135955_foundation.sql' },
      { status: 'D', file: '20260730134228_enrolment.sql' },
      { status: 'R100', file: '20260730142917_roll_numbers.sql' },
      { status: 'A', file: '20270112040000_new.sql' },
    ]);
    expect(problems).toHaveLength(3);
    expect(problems[0]).toContain('was changed');
    expect(problems[1]).toContain('was deleted');
    expect(problems[2]).toContain('was renamed');
  });
});

describe('what a new migration does', () => {
  it('passes a migration that only creates things', () => {
    expect(
      rulesOf(`
        create table public.receipt_note (id uuid primary key, tenant_id uuid not null references public.tenant(id), body text not null);
        create index receipt_note_tenant on public.receipt_note (tenant_id);
        alter table public.receipt_note enable row level security;
        alter table public.receipt_note add constraint receipt_note_body check (length(body) > 0);
        create or replace function public.add_receipt_note(p_body text) returns uuid language sql as $$ select gen_random_uuid(); $$;
      `),
    ).toEqual([]);
  });

  it('asks for a lock time limit when a table that already exists is changed', () => {
    expect(rulesOf(`alter table public.student add column nickname text;`)).toEqual(['lock-timeout']);
    expect(rulesOf(`set lock_timeout = '5s';\nalter table public.student add column nickname text;`)).toEqual([]);
    expect(rulesOf(`set local lock_timeout = '5s';\nalter table public.student add column nickname text;`)).toEqual([]);
  });

  it('flags an index built on a table in use, unless it is built concurrently', () => {
    expect(rulesOf(`set lock_timeout = '5s';\ncreate index student_nick on public.student (nickname);`)).toEqual(['index-concurrently']);
    expect(rulesOf(`set lock_timeout = '5s';\ncreate unique index if not exists student_nick on only public.student (nickname);`)).toEqual(['index-concurrently']);
    expect(rulesOf(`create index concurrently if not exists student_nick on public.student (nickname);`)).toEqual([]);
  });

  it('wants a concurrent index alone in its file, with no lock time limit before it', () => {
    // Tried against the local stack: after any other statement the tool answers
    // "CREATE INDEX CONCURRENTLY cannot be executed within a pipeline".
    expect(rulesOf(`set lock_timeout = '5s';\ncreate index concurrently student_nick on public.student (nickname);`)).toEqual(['index-concurrently']);
    expect(rulesOf(`create index concurrently a on public.student (a);\ncreate index concurrently b on public.student (b);`)).toEqual(['index-concurrently', 'index-concurrently']);
    expect(rulesOf(`-- why this index\ncreate index concurrently student_nick on public.student (nickname);\n`)).toEqual([]);
  });

  it('flags a NOT NULL column with no default', () => {
    expect(rulesOf(`set lock_timeout = '5s';\nalter table public.student add column house text not null;`)).toEqual(['not-null-column']);
    expect(rulesOf(`set lock_timeout = '5s';\nalter table public.student add column house text not null default 'none';`)).toEqual([]);
    expect(rulesOf(`set lock_timeout = '5s';\nalter table public.student add column house text;`)).toEqual([]);
  });

  it('flags a constraint that checks every row at once', () => {
    expect(rulesOf(`set lock_timeout = '5s';\nalter table public.student add constraint student_house check (house <> '');`)).toEqual(['constraint-not-valid']);
    expect(rulesOf(`set lock_timeout = '5s';\nalter table public.student add constraint student_house_fk foreign key (house_id) references public.house(id);`)).toEqual(['constraint-not-valid']);
    expect(rulesOf(`set lock_timeout = '5s';\nalter table public.student add constraint student_house check (house <> '') not valid;`)).toEqual([]);
    expect(rulesOf(`set lock_timeout = '5s';\nalter table public.student validate constraint student_house;`)).toEqual([]);
    // A file is one transaction: validating in the file that added the constraint keeps its lock.
    expect(rulesOf(`set lock_timeout = '5s';\nalter table public.student add constraint student_house check (house <> '') not valid;\nalter table public.student validate constraint student_house;`)).toEqual(['constraint-not-valid']);
  });

  it('flags drops, renames and type changes', () => {
    const sql = (s: string) => `set lock_timeout = '5s';\n${s}`;
    expect(rulesOf(sql(`alter table public.student drop column nickname;`))).toEqual(['destructive']);
    expect(rulesOf(sql(`alter table public.student rename column nickname to known_as;`))).toEqual(['destructive']);
    expect(rulesOf(sql(`alter table public.student rename to pupil;`))).toEqual(['destructive']);
    expect(rulesOf(sql(`alter table public.student alter column roll_no type bigint;`))).toEqual(['destructive']);
    expect(rulesOf(sql(`drop table if exists public.old_thing;`))).toEqual(['destructive']);
    // Dropping what the same file made (a scratch table) is nobody's business.
    expect(rulesOf(`create table public.scratch (id int);\ndrop table public.scratch;`)).toEqual([]);
  });

  it('keeps a new type value in a file of its own', () => {
    expect(rulesOf(`alter type public.app_role add value if not exists 'storekeeper';\nalter type public.app_role add value if not exists 'hostel_warden';`)).toEqual([]);
    expect(rulesOf(`alter type public.app_role add value 'bursar';\ninsert into public.role (code) values ('bursar');`)).toEqual(['enum-value-alone']);
  });

  it('gives the line of the statement', () => {
    const found = lintSql(`-- a comment\nset lock_timeout = '5s';\n\ncreate index student_nick\n  on public.student (nickname);`);
    expect(found).toEqual([{ rule: 'index-concurrently', line: 4, message: SQL_RULES['index-concurrently'] }]);
  });

  it('does not read comments, strings or function bodies as statements', () => {
    expect(
      rulesOf(`
        -- alter table public.student drop column nickname;
        /* create index x on public.student (id); */
        comment on table public.receipt is 'alter table public.student drop column x; -- not a statement';
        create or replace function public.f() returns void language plpgsql as $fn$
        begin
          alter table public.student drop column nickname;
          execute 'create index y on public.student (id)';
        end;
        $fn$;
      `),
    ).toEqual([]);
    expect(codeOnly(`select 'it''s -- fine'; -- gone\nselect 2;`)).toBe(`select ${' '.repeat(15)}; ${' '.repeat(7)}\nselect 2;`);
  });

  it('lets the author set a rule aside, with a reason', () => {
    const sql = `-- migration-check: allow index-concurrently, lock-timeout: the table was created in the previous migration and is empty\ncreate index receipt_note_made on public.receipt_note (made_at);`;
    expect(rulesOf(sql)).toEqual([]);
    expect(allowedRules(sql).get('index-concurrently')).toContain('is empty');
    // No reason, no exception.
    expect(rulesOf(`-- migration-check: allow index-concurrently:\ncreate index a on public.student (id);`)).toEqual(['index-concurrently', 'lock-timeout']);
    // Setting one rule aside leaves the others.
    expect(rulesOf(`-- migration-check: allow lock-timeout: a new, empty table\ncreate index a on public.student (id);`)).toEqual(['index-concurrently']);
  });

  it('every rule has an explanation, and the guide names every rule', () => {
    const guide = readFileSync(path.resolve(__dirname, '../docs/migrations.md'), 'utf8');
    for (const [rule, message] of Object.entries(SQL_RULES)) {
      expect(message.length, rule).toBeGreaterThan(40);
      expect(guide, rule).toContain(`\`${rule}\``);
    }
  });
});

describe('the migrations in this repository', () => {
  const dir = path.resolve(__dirname, '../supabase/migrations');
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();

  it('no two share a version', () => {
    const versions = files.map(versionOf);
    expect(new Set(versions).size).toBe(versions.length);
  });

  it('every file written since the rules meets them', () => {
    const broken = files.filter(ruledFile).flatMap((f) => lintSql(readFileSync(path.join(dir, f), 'utf8')).map((x) => `${f}:${x.line} ${x.rule}`));
    expect(broken).toEqual([]);
    expect(checkNames({ existing: files.filter((f) => !ruledFile(f)), added: files.filter(ruledFile), now: new Date() })).toEqual([]);
  });
});
