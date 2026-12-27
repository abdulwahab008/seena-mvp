# Changing the database

Every change to the database is a SQL file in `supabase/migrations/`. The files are applied in
name order, once each, to every database: yours, the one CI builds, staging, production.

Production is in use while a migration runs. A school is taking attendance and collecting fees at
the moment your `alter table` asks for a lock. The rules on this page exist so that a migration
either finishes without anyone noticing, or fails quickly and harmlessly and can be run again.

`pnpm check:migrations` checks the rules. CI runs it on every pull request.

## Making a migration

1. **Name.** `<14 digits>_<lower_case_words>.sql`. The digits are a UTC date and time,
   `YYYYMMDDHHMMSS`, and must sort after every file already on `main`.

   The newest files are dated ahead of the calendar (January 2027). Until the calendar passes
   them, name a new file by hand, a minute or more after the newest:

   ```bash
   ls supabase/migrations | tail -1
   ```

   After that, `supabase migration new <name>` stamps the current UTC time and is all you need.

2. **Write it** following the rules below.
3. **Functions** end with a `revoke` and a `grant` ([security-guard.md](security-guard.md)).
   **Policies, indexes and views** follow [database-shape.md](database-shape.md): helpers wrapped in
   `(select ...)`, an index on a foreign key the app filters on, views with `security_invoker`.
   Anything that decides access or money gets a database test in `supabase/tests/database/`.
4. **Apply and test** on your machine: `pnpm db:reset`, `pnpm db:test`.
5. **Types.** `pnpm db:types`, then `pnpm typecheck`. See "The types file" below.
6. **Before you merge**, look at `main` again. If someone merged a migration newer than yours in
   the meantime, rename yours to sort after it. A file that sorts before one that production has
   already run is refused by `supabase db push`.

## A merged migration never changes

Once a file is on `main` it is not edited, renamed or deleted. A database that already ran it
will not run it again, so the edit would reach only databases built later, and the two would
differ without anyone knowing. To change what a merged migration did, write a new one.

The check compares your branch with `main` and fails on any such edit.

## How a file is applied

Tried against the local stack with the command line tool CI uses (2.72.7):

- **A file is all or nothing.** If any statement fails, nothing in the file is kept.
- **Every lock a file takes is held until the file ends.** That is the other side of "all or
  nothing", and the reason some things below need a file of their own.
- **`set lock_timeout` lasts for the file it is in.** The next file starts without it.
- **`create index concurrently` works only as the single statement of a file.** After any other
  statement, a `set` included, the tool refuses it ("cannot be executed within a pipeline").
- **A value added to an enum cannot be used in the file that adds it.**

## The rules

They apply to tables that already exist. A table the same file creates is empty and unused, and
none of this applies to it.

| Rule | What it stops | Do this instead |
| --- | --- | --- |
| `lock-timeout` | Changing a table with no limit on how long to wait for it. On a busy table your statement queues behind a long query, and every read and write of that table queues behind your statement. The school stops. | Start the file with `set lock_timeout = '5s';`. If the table is busy, the migration fails within five seconds, nothing is changed, and you run it again. |
| `index-concurrently` | `create index` on a table in use: no row can be written until the index is built. | `create index concurrently ...`, as the only statement of its own file, with nothing before it. |
| `not-null-column` | `add column ... not null` with no default: it fails as soon as the table has one row. | Give it a default. Or add it nullable, fill it, and set `not null` in a later migration. |
| `constraint-not-valid` | `add constraint` (a check or a foreign key): every row is checked while the table is locked against reads and writes. | Add it `not valid` in one file. Run `alter table ... validate constraint ...` in the next file. Not in the same file: the lock from adding it would be held through the check. |
| `destructive` | Dropping or renaming a table or column, or changing a column's type. The version of the app that is live while the migration runs still uses the old shape, and breaks. | Three releases; see "Removing or renaming" below. |
| `enum-value-alone` | `alter type ... add value` together with other statements. | A file of its own for the new value; use it from the next file on. |

### Examples

A column and its index, two files:

```sql
-- 20270115090000_student_nickname.sql
set lock_timeout = '5s';

alter table public.student add column nickname text;
```

```sql
-- 20270115090100_student_nickname_index.sql
create index concurrently student_nickname_idx on public.student (nickname);
```

If a concurrent index fails part-way it stays behind, marked invalid. Drop it
(`drop index concurrently student_nickname_idx;`) before running the migration again.

A constraint, two files:

```sql
-- 20270116100000_challan_amount_check.sql
set lock_timeout = '5s';

alter table public.fee_challan
  add constraint fee_challan_net_not_negative check (net_paisa >= 0) not valid;
```

```sql
-- 20270116100100_challan_amount_check_validate.sql
set lock_timeout = '5s';

alter table public.fee_challan validate constraint fee_challan_net_not_negative;
```

### Removing or renaming

The app and the database are not released at the same instant, so for a while one version of the
app runs against the other version of the database. A change that only adds is safe in both
orders. A change that takes something away is safe only when nothing uses it any more.

1. **Add.** A migration adds the new column (or table). The app starts writing both, reading the
   old one. Release.
2. **Move.** Fill the new column for old rows. The app reads the new one. Release.
3. **Remove.** A migration drops the old column, with the rule set aside (next section) and a
   reason that says which release stopped using it.

### Setting a rule aside

Sometimes the rule does not fit: the table is a small lookup list, or step 3 above has come.
Say so in the file, with the reason. The reason is required, and the reviewer reads it.

```sql
-- migration-check: allow destructive: nothing has read student.roll_text since release 2027-01-20
set lock_timeout = '5s';

alter table public.student drop column roll_text;
```

Several rules at once: `-- migration-check: allow index-concurrently, lock-timeout: <reason>`.

## What the check cannot see

It reads the text of the file. It does not run it and does not know your data.

- An `update` or `delete` of a whole large table. It locks every row it touches until the file
  ends. Do large fills in batches, outside a migration or in several.
- SQL built inside a function or a `do` block. Function bodies are skipped.
- Whether a new function has the right access checks. That is what the database tests and the
  security guard test are for.
- How long anything takes on production's data. Try it on staging ([release.md](release.md)).

Files older than these rules (up to `20270112030000`) are not held to them. They are still not
allowed to change.

## The types file

`lib/database.types.ts` tells TypeScript what the database looks like. It starts as the
generator's output, and part of it is kept by hand: the generator cannot know that a database
function accepts NULL for an argument or may return NULL, so those are written `string | null` by
hand, and the code relies on them.

- `pnpm db:types` brings the file up to date with your local database. It keeps the text of every
  table and function whose columns or arguments did not change, takes the generator's text for
  what is new or changed, and drops what is gone. It prints what it did.
- Then `pnpm typecheck`. Where a function's arguments changed, its hand-written `| null` is gone
  and the type check shows you where to put it back.
- `pnpm check:db-types` only compares, and is what CI runs: the same tables, columns, foreign
  keys, functions, arguments and enum values, or the build fails.
- Foreign keys are in the file as each table's `Relationships`. The typed client needs them to
  read through a link (`select('*, campus(name)')`); without the link the result is typed as an
  error and the code has to cast, which hides real mistakes. When only a table's foreign keys
  changed, `pnpm db:types` rewrites its `Relationships` and leaves the rest of its text alone.

Do not resolve a merge conflict in this file by hand. Take either side, then run `pnpm db:types`.
