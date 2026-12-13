# Modules a school can have switched off

Three parts of the app are sold as modules: **Homework**, **Expenses** and **Transport**. Each
school is on a plan (Basic, Standard, Premium) that includes some of them, and the platform team
can switch a single module on or off for one school on top of its plan
(Platform → the school's card → Plan and modules). A school with no plan has all three.

## What "switched off" means

| | While the module is off |
|---|---|
| Staff menu | The module's entries are not shown. |
| Staff pages | Every page of the module shows "Transport is switched off" (or Homework, Expenses) in place of the page, with a way back to the dashboard. |
| Parent and student portals | The tile and menu link are not shown. Opening the address shows the same screen, worded for a parent or student. |
| Reading | Signed-in users read no rows of the module's tables, whatever screen or API call asks. |
| Writing | Every insert or update by a signed-in user is refused with `FEATURE_DISABLED`, through the API and through the database functions behind the screens. A screen that meets this says "This module is switched off for your school, so nothing was saved." |
| Records | Nothing is deleted. The rows stay where they are and are back when the module is switched on. |
| Jobs | Transport document reminders, the "boarded but not dropped" check and the monthly transport fee skip the school. Posting the transport fee by hand posts nothing. |

Switching takes effect on the next page load. Nobody has to sign in again.

## What still works while a module is off

Work that is not somebody using the module is never stopped by the switch:

- Withdrawing a student who rides the bus closes the bus allocation.
- The year rollover moves bus allocations to the new year's enrolment.
- Merging two duplicate student records moves the duplicate's bus requests and homework.
- Setting up the chart of accounts links the default expense heads to it.
- Housekeeping jobs that serve every school (clearing old drafts, rolling up GPS distance).

## Where it is enforced

1. **The database** (`supabase/migrations/20270112010000_audit_module_switches.sql`). Every table
   of a module has a restrictive row rule and a trigger, both named `<table>_module_switch`. This
   is the control: it holds whatever the screens do.
2. **The pages** (`lib/module-switches.ts`). Each area in `SWITCHED_AREAS` is closed by
   `<FeatureGate>` in its `layout.tsx`, so the page is not rendered and makes no reads.
3. **The menus**. The staff menu hides entries by their `feature` (`lib/navigation.ts`); the
   parent portal and the student portal leave out pages that lie in a switched area.

If the switches cannot be read at all (the database did not answer and there is no earlier
answer for the school), the pages are let through and the database decides. A screen never
tells someone their module is off on a guess.

## Adding a table to a module, or a new module

A new table whose name starts with `transport_`, `expense_`, `petty_cash_` or `homework` must be
put behind its switch in the migration that creates it:

```sql
select app.gate_module_tables('module.transport', array['transport_new_table']);
```

`supabase/tests/database/audit_module_switches.test.sql` fails until it is.

For a new module: add its code to `feature_flag` and `plan_feature`, call
`app.gate_module_tables()` with its tables, add its areas to `SWITCHED_AREAS`, give each area a
`layout.tsx` with `<FeatureGate area="...">`, and set `feature:` on its menu entries.
`lib/module-switches.test.ts` fails if an area has no gate or a menu entry is hidden by a switch
that no gate enforces.

A database function outside the module that has to change the module's rows as part of its own
work (as the rollover and the merge do) brackets that statement:

```sql
perform app.fn_module_gate_pass(true);
update public.transport_allocation ...;
perform app.fn_module_gate_pass(false);
```

Use this only for work that keeps records consistent. It must never be used to let a person use
a module their school does not have.

## Not covered

- `transport_vehicle_ping` (raw GPS points) has no switch of its own: no user can read or write
  it, and GPS ingest is governed by the separate `transport_gps` switch.
- Reports and dashboards outside the three modules that total a module's figures through their
  own database functions may still show the figures already recorded.
