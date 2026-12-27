# Database shape: indexes, policies, views and the school column

Rules about how tables, indexes, policies and views are built, and the test that keeps them:
`supabase/tests/database/audit_db_structure.test.sql`. When that test fails after your migration, its
first lines say what to change.

## 1. Policies ask "who is the caller" once per query

A helper with no arguments gives one answer for a whole query: `app.auth_tenant_id()`,
`app.auth_role()`, `app.auth_campus_ids()`, `auth.uid()`, `app.fn_fee_staff()` and the like. Written
bare in a policy, Postgres evaluates it again for every row the query touches. Wrapped in a
sub-select it is evaluated once.

```sql
-- yes
using (tenant_id = (select app.auth_tenant_id()))
using (campus_id = any ((select app.auth_campus_ids())::uuid[]))

-- no: once per row
using (tenant_id = app.auth_tenant_id())
```

A helper that returns a list needs the cast after the sub-select. Without it,
`= any ((select ...))` means "any row of a sub-query" and fails with `uuid = uuid[]`.

Migration `20270119010000` rewrote the 111 policies that used the bare form, on the app's tables and
on the file store. The test refuses a new one.

A helper that takes the row's own columns (`app.fn_campus_scope(tenant_id, campus_id)`) cannot be
wrapped and is not covered by this rule.

## 2. Indexes on foreign keys

Postgres does not index a foreign key column for you. Two things go wrong without one:

- **Removing or re-keying the parent row** reads the whole child table to find rows that point at it.
  Removing an empty section used to read every attendance row of every school.
- **Listing children by parent** (`where section_id = ...`) reads the whole table too, unless another
  index happens to start with that column.

Not every foreign key needs one. Each index costs a little on every insert and update, and most of the
1,886 foreign keys are on small setup tables or point at rows that are never removed (the school, a
campus, a session, the member of staff who created the row). An index is added when one of these is
true:

1. the app filters on the column directly;
2. the table grows with daily use and the parent is something the app or a nightly job removes
   (a section, an enrolment, a student record, an exam subject, a timetable version);
3. an access check uses it. `guardian.auth_user_id` is read by the parent portal's access check on
   every request.

Migrations `20270119030100` to `20270119032900` add 29 such indexes, named `idx_fk_<table>_<column>`.
Each is `create index concurrently` in a file of its own (see [migrations.md](migrations.md)).

To list the foreign keys that still have no index starting with their columns:

```sql
select fk.conrelid::regclass as child_table,
       (select string_agg(a.attname, ', ' order by k.ord)
          from unnest(fk.conkey) with ordinality k(attnum, ord)
          join pg_attribute a on a.attrelid = fk.conrelid and a.attnum = k.attnum) as columns,
       fk.confrelid::regclass as parent_table,
       fk.confdeltype as on_delete        -- a: refuse, c: cascade, n: set null
  from pg_constraint fk
 where fk.contype = 'f' and fk.connamespace = 'public'::regnamespace
   and not exists (
     select 1 from pg_index i
      where i.indrelid = fk.conrelid and i.indisvalid
        and (i.indkey::int2[])[0:cardinality(fk.conkey) - 1] @> fk.conkey
        and (i.indkey::int2[])[0:cardinality(fk.conkey) - 1] <@ fk.conkey)
 order by 3, 1;
```

Known and left as it is: about 320 of them point at `app_user` or `auth.users` (`created_by`,
`approved_by` and so on). Removing a sign-in account therefore checks each of those tables. The app
does that only when it undoes a half-created login or deletes a staff record entered by mistake. If a
school's data makes that slow, index the largest of those tables, not all of them.

## 3. No index repeats another

Two indexes on the same table with the same columns, in the same order, with the same filter, are one
index paid for twice. The usual way to get one: a `unique` constraint already made an index, and a
`create index` on the same columns was added next to it. Migration `20270119020000` dropped sixteen.
The test names the pair when a new one appears; drop the one that is not the constraint's.

## 4. Views run with the caller's rights

Every view is created `with (security_invoker = true)`, so the row rules of the tables underneath
apply to whoever reads it. Without that option a view reads, and writes, with the rights of its owner.

Two views are deliberately the exception:

| View | Why |
| --- | --- |
| `v_transport_crew_public` | The crew table is readable only by the transport manager, HR, the principal and the owner. This view gives other staff the crew's name and phone, with the CNIC masked. |
| `v_transport_route_crew` | The current vehicle and crew of each route, CNIC masked, for the same readers. |

Both carry their own filter (the caller's campuses, never a parent or student), are barrier views, and
are **read-only**: signed-in users hold `select` on them and nothing else. Until migration
`20270119020000` they were writable, and a write through such a view is checked against the owner,
so any member of staff could change or delete crew records of their campus. A new view of this kind
has to be added to the test by name and must be read-only as well.

## 5. Tables without a school column

Nearly every table has `tenant_id`, and its row rules compare it with the caller's school. 85 tables do
not. They are listed by name in the test, each as one of two kinds:

- **child**: its rows belong to a parent row that carries the school (a challan line to its challan, a
  payroll line to its run). The list names the parent, and the test checks the foreign key exists. Its
  policies must reach the school through that parent.
- **shared**: nothing in it belongs to one school. Catalogues (`permission`, `plan`, `feature_flag`,
  `report_dataset`), platform tables (`tenant`, `platform_admin`, `platform_audit_log`), and records made
  before anyone has signed in (`login_attempt`, `otp_attempt`, `school_registration_request`).

For all of them the test checks that row security is on, that at least one policy exists, and that
visitors who are not signed in can read none of them.

A new table without `tenant_id` fails the test until it is added to the list. Prefer adding the
column: a rule that compares one column is harder to get wrong than one that joins to a parent.
