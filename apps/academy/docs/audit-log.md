# The audit log (Academy)

Every change to a school's records writes a row to `audit_log`: who, when, which table, the row
before and the row after. This page says how a row gets there, how the log is protected against
being edited afterwards, what to do when the nightly check finds a problem, which tables are
covered and what is kept out of the log.

Migrations: `20270111010000_audit_chain_background_seal.sql` and
`20270111020000_audit_coverage_and_redaction.sql`. Tests:
`supabase/tests/database/audit_chain.test.sql` and `audit_coverage.test.sql`.

## How a change gets into the log

1. **The change writes its audit row and nothing else.** The trigger (`app.tg_audit_row`) builds
   the row and inserts it. It takes no lock and reads nothing, so one user's long job (a month's
   challans, an import, a promotion run) no longer makes the attendance register or the cash
   counter wait.
2. **A background job links the row into the school's chain.** Every minute `app.seal_audit_chain()`
   (job `audit_chain_seal`) takes the rows that are waiting, oldest first, and gives each one the
   next position in its school's chain (`chain_seq`) and a hash over its own content and the hash
   of the row before it (`prev_hash`, `row_hash`). Changing or removing a linked row breaks the
   chain from that point on, and the check finds it.
3. **Nobody can change or delete a row.** A row can be linked once. Any other update, and any
   delete, is refused for every user, the app's own server key included
   (`AUDIT_LOG_IS_APPEND_ONLY`). Only the database owner, after switching those rules off, can
   edit the log, and that is what the chain is there to show.

Between being written and being linked (about a minute) a row is protected by rule 3 only, not yet
by the chain.

One run of the linker links at most 50,000 rows, so a run never takes long however much is
waiting; the next run, a minute later, carries on. Measured on the development machine: 50,000
rows in about 4 seconds.

## The nightly check

Between midnight and 05:00 Pakistan time, every ten minutes, `app.check_audit_chain()` (job
`audit_chain_verify`) walks each school's chain from the first row and recomputes every hash. It
finds:

| What happened | What the check reports |
| --- | --- |
| A row's content was changed | `row_hash does not match this row's own stored fields` |
| A row was removed from the middle | `2 row(s) are missing from the chain before this one (positions 91 to 92)` |
| A row was slipped in at a position that is taken | `two rows claim position 40 in the chain` |
| Rows were removed from the end | `the chain ends at position 90 but 100 rows were linked: rows are missing from the end` |

One run walks at most 500,000 rows and remembers where it stopped, so a long log is walked over
several runs, and over several nights once all schools together hold more than about 15 million
audit rows. A school is walked again once its last finished walk is more than twelve hours old.
Measured on the development machine: 200,000 rows in about 3 seconds.

Each finished walk writes one row to `audit_chain_verification`: `ok` or `broken`, the rows
checked, and for a break the audit row, its position and the reason. The owner of a school can
read their own school's results.

To check one school now, all of it, from the SQL editor:

```sql
select status, rows_checked, broken_reason from public.run_audit_chain_verification('<school id>');
```

For a log of more than a few million rows, run that from a direct database connection after
`set statement_timeout = 0;` (the SQL editor stops a long statement).

## Alerts

The 15-minute job check (`/api/internal/health/watch`, see `monitoring.md`) also asks the
database for the audit log's health and raises two alerts of its own:

| Log `event` | Alert | Meaning |
| --- | --- | --- |
| `audit_chain_broken` | "The audit log of 1 school failed its integrity check" | The latest check of a school found a changed or missing row, and nobody has acknowledged it yet. |
| `audit_chain_waiting` | "Audit rows of 1 school are not being linked" | Rows have been waiting for more than half an hour and the linker has not touched that school in that time. |

School ids are written to the server log, not posted to the chat channel.

## When the check fails

A break means someone with direct database access changed or removed audit rows, or rows were
lost (for example in a restore). The app cannot do either. Treat it as an incident.

1. Read what was found:

   ```sql
   select run_at, rows_checked, broken_chain_seq, broken_audit_log_id, broken_reason
     from public.audit_chain_verification
    where tenant_id = '<school id>' order by run_at desc limit 5;

   select * from public.audit_log where id = '<broken_audit_log_id>';
   ```

2. Find out what happened: who had database access at the time, and what the row says in the
   latest backup from before the break.
3. When it has been looked into, record that, with what was found:

   ```sql
   select public.acknowledge_audit_chain_break('<school id>', 'Row edited by hand on 3 March while fixing ticket 412; compared with the backup of 2 March.');
   ```

   This can only be run by the database owner (SQL editor), not through the app. The alert
   stops. The next check starts from the first row and carries on past exactly this break: the
   same row changed again, or any other row, is reported as a new break. The note is kept in
   `app.audit_chain_known_break`.

   If the function answers `CHAIN_MOVED_ON`, rows were linked after the check ran. Run the check
   again (the statement above) and acknowledge what it reports.

Acknowledging does not repair anything. The changed row stays as it is, and removed rows stay
removed; the record of the break and your note are what remains.

## When rows are not being linked

`audit_chain_waiting` means the job `audit_chain_seal` is not running. Check the job list
(`background-jobs.md`): `select * from app.schedule_health() where problem is not null;`. Nothing
is lost while it is down: rows keep being written, and they are linked, in order, when the job
runs again.

## Setting up in production

Nothing beyond `background-jobs.md`: the two jobs are on the job list, and deploying the
migrations registers them where `pg_cron` is on.

Where `pg_cron` is off, the hosting plan's daily cron calls `/api/internal/audit/seal`
(`vercel.json`), which links what is waiting and raises the two alerts. Rows are then linked once
a day instead of once a minute, and the nightly check does not run; run it by hand with the
statement above.

### The first run after this change

Rows written before this change were hashed as they were written. The linker gives them a place
in the new chain on its first runs (50,000 rows a minute), and checks their old links on the
way. Anything that does not add up is written to `audit_chain_verification` as `broken` with a
reason that starts "Found while moving an older row into the rebuilt chain"; at most 20 per
school are listed, and `app.audit_chain_state.old_rows_flagged` has the count. These can raise
the `audit_chain_broken` alert until the first nightly check of the rebuilt chain passes, or
until you acknowledge them as above.

The old check could not tell an edited row from two harmless things, and reported both as a
break: a row written directly by one of eleven functions (changing a user's role, requiring
two-step sign-in, a refused write-off), and any row written before the database was moved to
Pakistan time. The linker allows for both, so what it flags is neither of those.

## What is in the log

A table is audited when it has a trigger that runs `app.tg_audit_row()`. 324 of the school's
tables have one. The ones that do not are logs, counters, queues and computed figures, where a
row per write would only be noise.

Since step 2.26 the log also covers the tables that decide access and the school's rules: which
campuses a user sees, what a custom role may do, which modules are switched on, the plan, fee
policy and late-fee rules, the bank account printed on challans, retention policy, approval
chains, message templates, the leave ledger and contract pay.

To audit a new table:

```sql
create trigger my_table_audit after insert or update or delete on public.my_table
  for each row execute function app.tg_audit_row();
```

A table whose rows have no `tenant_id` names the parent that has one, as the trigger's argument:
`app.tg_audit_row('campus')`, `('staff')`, `('role')`, `('fee_structure')` or
`('staff_contract')`. For another parent, add a branch to `app.fn_audit_tenant_via`.

`audit_coverage.test.sql` counts the tables without an audit trigger. Adding a table without one
changes the count and fails the test, so the choice is made on purpose each time.

### Tables that belong to no school

Who is a platform admin, what each plan includes, the feature flags, the permission list and what
each built-in role may do are recorded in `platform_audit_log`, which only platform admins read.
It is append-only. A change made by a migration or from the SQL editor has no signed-in user; the
row then shows the database role (`db_role`).

## What is kept out of the log

Columns listed in `audit_redacted_column` are written as `"[redacted]"` in the before and after
copies (an empty value stays empty, so "it was filled in" is still visible). The list holds
passwords and tokens, the stored hashes of device and portal secrets, CNIC, B-Form and passport
numbers, bank account numbers and IBANs, hostel visitors' details, and the text of appraisals,
disciplinary records and staff grievances (a grievance may be about the owner, who reads this log). The whole list: `select * from public.audit_redacted_column order by 1, 2;`

To keep another column out:

```sql
insert into public.audit_redacted_column (table_name, column_name) values ('my_table', 'my_secret');
```

`audit_coverage.test.sql` fails when an audited table has a column whose name looks like an
identity number, a bank account or a secret and is not on the list.

Two limits:

- Redaction applies to rows written from the day a column is listed. Rows already in the log
  keep what they were written with, because the log cannot be edited.
- Pay amounts are not redacted. "Who changed whose salary, from what to what" is what an owner
  opens the log for. Those tables are readable by the owner only (`family-privacy.md`).

## What this does not do

- It does not protect against a database superuser who rewrites the whole chain and the linker's
  own record (`app.audit_chain_state`) consistently. Guarding against that needs a copy of the
  log, or of the chain's latest hash, kept outside the database.
- There is no screen for the check results or for acknowledging a break; both are SQL.
- The before and after copies hold the whole row, not only the columns that changed, so the log
  grows by roughly the size of each changed row twice over.
