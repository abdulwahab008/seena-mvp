-- pgTAP tests for audit step 2.27, part 1 (HR-06 / ARCH-05): a module that is switched off is off.
--
-- Before 20270112010000 the switch hid the menu and four tables refused writes; the other tables
-- of Transport, Expenses and Homework took no notice. These tests switch all three off for one
-- school and check, for staff, a parent and the jobs:
--   * every table of the three modules carries the two rules (so a new table cannot be forgotten);
--   * rows are hidden and writes are refused, through the API and through the functions behind
--     the screens, and nothing is deleted;
--   * work that is not a person using the module still goes through: jobs, changes that follow
--     from another change, the year rollover, merging duplicate students, the chart of accounts;
--   * the jobs that act for a school skip it;
--   * another school is not touched, and everything is back when the module is switched on.
begin;
select plan(46);

-- ── fixtures ────────────────────────────────────────────────────────────────────────────────

select public.provision_tenant('test-modsw-a', 'Switch Co', 'owner@modsw.test');
select public.provision_tenant('test-modsw-b', 'Other Switch Co', 'owner@modswb.test');
select id as tenant_id from public.tenant where slug = 'test-modsw-a' \gset
select id as tenant_b_id from public.tenant where slug = 'test-modsw-b' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as campus_b_id from public.campus where tenant_id = :'tenant_b_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as class1_id from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset

select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as tm_uid \gset
select gen_random_uuid() as super_uid \gset
select gen_random_uuid() as parent_uid \gset
select gen_random_uuid() as b_owner_uid \gset
insert into auth.users (id, email, aud, role, encrypted_password) values
  (:'owner_uid', 'o@modsw.test', 'authenticated', 'authenticated', 'x'),
  (:'tm_uid', 'tm@modsw.test', 'authenticated', 'authenticated', 'x'),
  (:'super_uid', 'platform@modsw.test', 'authenticated', 'authenticated', 'x'),
  (:'b_owner_uid', 'o@modswb.test', 'authenticated', 'authenticated', 'x');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Owner'),
  (:'tm_uid', :'tenant_id', 'transport_manager', 'Transport Manager'),
  (:'super_uid', :'tenant_id', 'super_admin', 'Platform'),
  (:'b_owner_uid', :'tenant_b_id', 'owner', 'Other Owner');
insert into public.user_campus (user_id, campus_id, tenant_id) values (:'tm_uid', :'campus_id', :'tenant_id') on conflict do nothing;
-- Modules are switched by the platform team, not by anyone inside a school.
insert into public.platform_admin (user_id) values (:'super_uid');

-- psql variables for "act as": the claims a signed-in user of each kind carries.
select json_build_object('sub', :'owner_uid', 'tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text as as_owner \gset
select json_build_object('sub', :'tm_uid', 'tenant_id', :'tenant_id', 'app_role', 'transport_manager', 'campus_ids', json_build_array(:'campus_id'))::text as as_tm \gset
select json_build_object('sub', :'super_uid', 'tenant_id', :'tenant_id', 'app_role', 'super_admin')::text as as_platform \gset
select json_build_object('sub', :'parent_uid', 'tenant_id', :'tenant_id', 'app_role', 'parent')::text as as_parent \gset
select json_build_object('sub', :'b_owner_uid', 'tenant_id', :'tenant_b_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_b_id'))::text as as_b_owner \gset

-- Students: a rider, a classmate, and a duplicate record (not enrolled) with a parent.
set local role authenticated;
select set_config('request.jwt.claims', :'as_owner', true);
select public.set_class_level_active(id, false) from public.class_level where tenant_id = :'tenant_id' and code <> '1';
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'class1_id'::uuid, 'A', 40) as section_id \gset
select public.create_student(:'campus_id'::uuid, 'Rider One', '2015-01-01'::date, 'male') as s1 \gset
select public.create_student(:'campus_id'::uuid, 'Class Mate', '2015-02-01'::date, 'male') as s3 \gset
select public.create_student(:'campus_id'::uuid, 'Rider One Again', '2015-01-01'::date, 'male') as s2 \gset
select public.enrol_student(:'section_id'::uuid, :'s1'::uuid) as e1 \gset
select public.enrol_student(:'section_id'::uuid, :'s3'::uuid) as e3 \gset
select public.fn_find_or_create_guardian(p_name_en => 'Rider Father', p_phone_e164 => '+923008870001') as g1 \gset
select public.link_guardian(:'s2'::uuid, :'g1'::uuid, 'father'::public.guardian_relationship, true, true);
reset role;
insert into auth.users (id, phone, phone_confirmed_at, encrypted_password, aud, role) values (:'parent_uid', '923008870001', now(), 'x', 'authenticated', 'authenticated');
update public.guardian set auth_user_id = :'parent_uid' where id = :'g1';

-- Transport, in use: a route with a stop, a bus whose fitness certificate runs out in ten days,
-- a driver, and the rider allocated from today.
set local role authenticated;
select set_config('request.jwt.claims', :'as_tm', true);
select public.save_transport_route(:'campus_id'::uuid, 'R-01', 'Morning Route', 'morning') as route_id \gset
select public.save_fare_slab(:'campus_id'::uuid, 'ZONE-A', 'Zone A', 300000, (current_date - 60)) as slab_id \gset
select public.add_transport_stop(:'route_id'::uuid, 'Gate', null, null, null, '06:45', '14:10', :'slab_id'::uuid) as stop_id \gset
select public.save_transport_vehicle(:'campus_id'::uuid, 'SW-1001', 30) as bus_id \gset
select public.add_vehicle_document(:'bus_id'::uuid, 'fitness', current_date + 10);
select public.add_vehicle_document(:'bus_id'::uuid, 'insurance', current_date + 400);
select public.add_vehicle_document(:'bus_id'::uuid, 'token_tax', current_date + 400);
select public.save_transport_crew(:'campus_id'::uuid, 'Driver', '35202-7777777-1', 'driver', null, 'L1', 'HTV', current_date + 400, current_date - 30) as driver_id \gset
select public.assign_transport_trip(:'route_id'::uuid, :'bus_id'::uuid, :'driver_id'::uuid, current_date - 30);
select public.allocate_transport(:'s1'::uuid, :'stop_id'::uuid, :'stop_id'::uuid, current_date) as alloc_id \gset

-- The parent of the duplicate record asked for the bus, and the request was approved.
select set_config('request.jwt.claims', :'as_parent', true);
select public.submit_transport_request(:'s2'::uuid, 'start', null, 'From the old gate') as req_id \gset
select set_config('request.jwt.claims', :'as_tm', true);
select public.decide_transport_request(:'req_id'::uuid, true, 'Route 1');

-- Expenses and Homework, in use: a budget, and the two homework limits.
select set_config('request.jwt.claims', :'as_owner', true);
select id as head_id from public.expense_head where code = 'UTILITIES' \gset
select public.set_expense_budget(:'head_id'::uuid, :'campus_id'::uuid, :'session_id'::uuid, date_trunc('month', current_date)::date, 500000);
select public.set_homework_load_policy(:'campus_id'::uuid, :'session_id'::uuid, 3, 90);
select public.set_homework_notification_cap(5);

reset role;
select set_config('request.jwt.claims', '', true);
select count(*)::int as heads_before from public.expense_head where tenant_id = :'tenant_id' \gset
-- Allocating the rider posted this month's fee already; the posting checks below use next month.
select count(*)::int as charges_before from public.fee_ledger where source_id = :'alloc_id'::uuid \gset
select (date_trunc('month', current_date) + interval '1 month')::date as next_month \gset

-- ── every table of the three modules carries the rules ──────────────────────────────────────

-- A table added to one of the modules later must be put behind the switch too: this fails until
-- it is named in a call to app.gate_module_tables(). The GPS ping table is the one exception
-- (no user can reach it and it is written many times a second).
create temp table module_table as
  select c.relname::text as name
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
   where c.relkind in ('r', 'p') and not c.relispartition
     and (c.relname ~ '^(transport_|expense_|petty_cash_|homework)' or c.relname = 'student_transport')
     and c.relname !~ '^transport_vehicle_ping';

select cmp_ok((select count(*)::int from module_table), '>=', 36, 'the three modules have at least the 36 tables this change covers');
select is(
  (select coalesce(string_agg(m.name, ', ' order by m.name), '')
     from module_table m
    where not exists (select 1 from pg_catalog.pg_policies p
                       where p.schemaname = 'public' and p.tablename = m.name
                         and p.policyname = m.name || '_module_switch' and p.permissive = 'RESTRICTIVE' and p.cmd = 'ALL')),
  '', 'every table of the three modules has the row rule that hides it while the module is off');
select is(
  (select coalesce(string_agg(m.name, ', ' order by m.name), '')
     from module_table m
    where not exists (select 1 from pg_catalog.pg_trigger t
                       where t.tgrelid = ('public.' || quote_ident(m.name))::regclass
                         and t.tgname = m.name || '_module_switch' and t.tgenabled = 'O')),
  '', 'and the trigger that refuses a signed-in user''s write');
select is(
  (select count(*)::int from pg_catalog.pg_class c join module_table m on c.oid = ('public.' || quote_ident(m.name))::regclass where not c.relrowsecurity),
  0, 'and row-level security is on for all of them');

select throws_ok(
  $$ select app.gate_module_tables('module.no_such', array['homework']) $$,
  '22023', null, 'a table cannot be put behind a switch that does not exist');
select ok(
  not has_function_privilege('authenticated', 'app.fn_module_gate_pass(boolean)', 'execute')
  and not has_function_privilege('anon', 'app.fn_module_gate_pass(boolean)', 'execute')
  and not has_function_privilege('authenticated', 'app.gate_module_tables(text, text[])', 'execute'),
  'no API role can open the pass for system work or re-point a switch');

-- ── switched off: rows hidden, writes refused, nothing deleted ──────────────────────────────

set local role authenticated;
select set_config('request.jwt.claims', :'as_platform', true);
select public.set_tenant_feature(:'tenant_id', 'module.transport', false);
select public.set_tenant_feature(:'tenant_id', 'module.expenses', false);
select public.set_tenant_feature(:'tenant_id', 'module.homework', false);

select set_config('request.jwt.claims', :'as_owner', true);
select is(
  (select count(*) from public.transport_route) + (select count(*) from public.transport_stop) + (select count(*) from public.transport_fare_slab)
  + (select count(*) from public.transport_vehicle) + (select count(*) from public.transport_vehicle_document) + (select count(*) from public.transport_crew)
  + (select count(*) from public.transport_trip_assignment) + (select count(*) from public.transport_allocation) + (select count(*) from public.transport_request),
  0::bigint, 'Transport off: the owner reads no transport rows of any kind');
select is(
  (select count(*) from public.expense_head) + (select count(*) from public.expense_budget) + (select count(*) from public.petty_cash_account),
  0::bigint, 'Expenses off: no heads, budgets or petty cash');
select is(
  (select count(*) from public.homework_load_policy) + (select count(*) from public.homework_notification_policy),
  0::bigint, 'Homework off: the homework limits are hidden too');

select set_config('request.jwt.claims', :'as_tm', true);
select throws_ok(
  format($$ select public.save_transport_route(%L, 'R-02', 'Second Route', 'morning') $$, :'campus_id'),
  '42501', 'FEATURE_DISABLED', 'Transport off: the function behind "Add route" is refused');
select throws_ok(
  format($$ select public.add_vehicle_document(%L, 'fitness', current_date + 365) $$, :'bus_id'),
  '42501', 'FEATURE_DISABLED', 'and so is adding a vehicle document');
select throws_ok(
  format($$ insert into public.transport_route (tenant_id, campus_id, code, name, shift) values (%L, %L, 'R-03', 'Direct', 'morning') $$, :'tenant_id', :'campus_id'),
  '42501', null, 'and a direct write through the API');
with touched as (update public.transport_route set name = 'Renamed' where id = :'route_id' returning 1)
select is((select count(*) from touched), 0::bigint, 'a direct update finds no row to change');

select set_config('request.jwt.claims', :'as_parent', true);
select is((select count(*) from public.transport_request), 0::bigint, 'Transport off: the parent no longer sees the bus request');
select throws_ok(
  format($$ select public.submit_transport_request(%L, 'stop') $$, :'s2'),
  '42501', 'FEATURE_DISABLED', 'and cannot file a new one');

select set_config('request.jwt.claims', :'as_owner', true);
select throws_ok(
  format($$ select public.set_expense_budget(%L, %L, %L, date_trunc('month', current_date)::date, 900000) $$, :'head_id', :'campus_id', :'session_id'),
  '42501', 'FEATURE_DISABLED', 'Expenses off: a budget cannot be set');
select throws_ok(
  format($$ select public.create_petty_cash_account(%L, 2000000, 200000, %L) $$, :'campus_id', :'owner_uid'),
  '42501', 'FEATURE_DISABLED', 'nor a petty cash account opened');
select throws_ok(
  format($$ select public.set_homework_load_policy(%L, %L, 5, 120) $$, :'campus_id', :'session_id'),
  '42501', 'FEATURE_DISABLED', 'Homework off: the daily homework limit cannot be changed from Settings');
select throws_ok(
  $$ select public.set_homework_notification_cap(9) $$,
  '42501', 'FEATURE_DISABLED', 'nor the reminder cap');

reset role;
select set_config('request.jwt.claims', '', true);
select is(
  (select count(*) from public.transport_route where tenant_id = :'tenant_id') || '|' ||
  (select count(*) from public.transport_allocation where tenant_id = :'tenant_id') || '|' ||
  (select count(*) from public.transport_request where tenant_id = :'tenant_id') || '|' ||
  (select count(*) from public.expense_budget where tenant_id = :'tenant_id') || '|' ||
  (select count(*) from public.homework_load_policy where tenant_id = :'tenant_id') || '|' ||
  ((select count(*) from public.expense_head where tenant_id = :'tenant_id') = :'heads_before'::int),
  '1|1|1|1|1|true', 'nothing was deleted or added: the rows are kept for when the module is switched on');
select is(
  (select amount_paisa from public.expense_budget where tenant_id = :'tenant_id') || '|' ||
  (select max_assignments_per_day from public.homework_load_policy where tenant_id = :'tenant_id') || '|' ||
  (select daily_cap_per_campus from public.homework_notification_policy where tenant_id = :'tenant_id'),
  '500000|3|5', 'and none of the refused changes was saved');

-- ── another school is not touched ───────────────────────────────────────────────────────────

set local role authenticated;
select set_config('request.jwt.claims', :'as_b_owner', true);
select lives_ok(
  format($$ select public.save_transport_route(%L, 'B-01', 'Other School Route', 'morning') $$, :'campus_b_id'),
  'a school whose Transport is on still adds routes');
select is((select count(*) from public.transport_route), 1::bigint, 'and reads them');

-- ── work that is not a person using the module ──────────────────────────────────────────────

-- A job: no signed-in user.
reset role;
select set_config('request.jwt.claims', '', true);
select lives_ok(
  format($$ update public.transport_route set name = 'Morning Route (A)' where id = %L $$, :'route_id'),
  'a job (no signed-in user) can still maintain a switched-off school''s rows');

-- The same statement on behalf of a signed-in user, from inside a function that runs with the
-- database's own rights (so the row rule does not apply to it): the trigger is what refuses.
select set_config('request.jwt.claims', :'as_owner', true);
select throws_ok(
  format($$ update public.transport_allocation set starts_on = starts_on where id = %L $$, :'alloc_id'),
  '42501', 'FEATURE_DISABLED', 'a signed-in user''s write is refused even where the row rule does not reach');
select lives_ok(
  format($$ do $do$ begin
              perform app.fn_module_gate_pass(true);
              update public.transport_allocation set starts_on = starts_on where id = %L;
              perform app.fn_module_gate_pass(false);
            end $do$ $$, :'alloc_id'),
  'work that marks itself with the pass goes through');
select throws_ok(
  format($$ update public.transport_allocation set starts_on = starts_on where id = %L $$, :'alloc_id'),
  '42501', 'FEATURE_DISABLED', 'and the pass ends with that work');

-- Year rollover: the rider's allocation is moved to the enrolment that is current now. (It is
-- pointed at another enrolment first, as it would be after a promotion.)
select set_config('request.jwt.claims', '', true);
update public.transport_allocation set enrolment_id = :'e3' where id = :'alloc_id';
select set_config('request.jwt.claims', :'as_owner', true);
select is(app.fn_carry_allocations_forward(:'tenant_id'::uuid), 1, 'Transport off: the year rollover still carries a bus allocation to the new year''s enrolment');
select is((select enrolment_id from public.transport_allocation where id = :'alloc_id'), :'e1'::uuid, 'and it points at the right enrolment');

-- Setting up the chart of accounts links the default expense heads to it.
set local role authenticated;
select set_config('request.jwt.claims', :'as_owner', true);
select lives_ok($$ select public.ensure_chart_of_accounts() $$, 'Expenses off: the chart of accounts can still be set up');
reset role;
select is(
  (select gl_code from public.expense_head where tenant_id = :'tenant_id' and code = 'UTILITIES'), '5100',
  'and the default expense heads are linked to it, ready for when Expenses is switched on');

-- Merging the duplicate record into the rider moves the duplicate's bus request and parent.
set local role authenticated;
select set_config('request.jwt.claims', :'as_owner', true);
select lives_ok(
  format($$ select public.merge_students(%L, %L) $$, :'s1', :'s2'),
  'Transport off: two duplicate students can still be merged');
reset role;
select is((select student_id from public.transport_request where id = :'req_id'), :'s1'::uuid, 'and the duplicate''s bus request moves to the record that is kept');

-- ── the jobs skip a switched-off school ─────────────────────────────────────────────────────

select set_config('request.jwt.claims', '', true);
select public.transport_document_expiry_digest(current_date);
select is(
  (select count(*) from public.transport_document_alert where tenant_id = :'tenant_id'), 0::bigint,
  'Transport off: no reminder goes out about the bus''s fitness certificate');
select is(
  app.fn_post_transport_month(:'tenant_id'::uuid, :'next_month'::date), 0,
  'and the monthly transport fee is not posted');
set local role authenticated;
select set_config('request.jwt.claims', :'as_owner', true);
select is(
  public.post_transport_charges(:'next_month'::date), 0,
  'nor when someone posts it by hand');
reset role;
select is(
  (select count(*)::int from public.fee_ledger where source_id = :'alloc_id'::uuid), :'charges_before'::int,
  'no new transport charge reached the family''s account');

-- ── switched on again: everything is back ───────────────────────────────────────────────────

set local role authenticated;
select set_config('request.jwt.claims', :'as_platform', true);
select public.set_tenant_feature(:'tenant_id', 'module.transport', true);
select public.set_tenant_feature(:'tenant_id', 'module.expenses', true);
select public.set_tenant_feature(:'tenant_id', 'module.homework', true);

select set_config('request.jwt.claims', :'as_owner', true);
select is(
  (select count(*) from public.transport_route) || '|' || (select count(*) from public.transport_allocation) || '|' ||
  (select count(*) from public.expense_budget) || '|' || (select count(*) from public.homework_load_policy),
  '1|1|1|1', 'switched on: the same rows are back');
select lives_ok($$ select public.set_homework_notification_cap(9) $$, 'and the module can be written again');
select is(public.post_transport_charges(:'next_month'::date), 1, 'the monthly transport fee is posted again');

select set_config('request.jwt.claims', :'as_parent', true);
select is((select count(*) from public.transport_request), 1::bigint, 'the parent sees the bus request again, now on the merged record');

reset role;
select set_config('request.jwt.claims', '', true);
select public.transport_document_expiry_digest(current_date);
select is(
  (select count(*) from public.transport_document_alert where tenant_id = :'tenant_id'), 1::bigint,
  'and the reminder about the fitness certificate goes out');

-- ── a change that follows from another change is never blocked ──────────────────────────────

-- With Transport off again, the owner withdraws the rider. Ending the enrolment closes the bus
-- allocation (trg_enrolment_end_transport): that follows from the withdrawal, it is not the owner
-- using Transport, and it must not make the withdrawal fail.
set local role authenticated;
select set_config('request.jwt.claims', :'as_platform', true);
select public.set_tenant_feature(:'tenant_id', 'module.transport', false);
select set_config('request.jwt.claims', :'as_owner', true);
select lives_ok(
  format($$ select public.withdraw_student(%L, current_date, 'relocation') $$, :'s1'),
  'Transport off: a student who rides the bus can still be withdrawn');
reset role;
select set_config('request.jwt.claims', '', true);
select is(
  (select ends_on from public.transport_allocation where id = :'alloc_id'), current_date,
  'and the bus allocation is closed with the enrolment');

-- ── the four first rules are still there ────────────────────────────────────────────────────

select is(
  (select count(*)::int from pg_catalog.pg_trigger t
    where t.tgname in ('homework_require_feature', 'expense_head_require_feature', 'expense_voucher_require_feature', 'student_transport_require_feature')
      and not t.tgisinternal),
  4, 'the four tables that were gated before keep their first trigger as well');
select is(
  (select count(*)::int from pg_catalog.pg_policies p
    where p.schemaname = 'public' and p.policyname in ('homework_feature_gate', 'expense_head_feature_gate', 'expense_voucher_feature_gate', 'student_transport_feature_gate')),
  4, 'and their first row rule');

select * from finish();
rollback;
