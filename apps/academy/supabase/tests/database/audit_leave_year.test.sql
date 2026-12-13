-- pgTAP tests for audit step 3.33b (ACADEMY_AUDIT.md: HR-12).
--
-- Leave is given by a nightly job, once per person, leave type and year; unused days lapse when
-- the year ends, except what the leave type lets a person carry over; nothing in the ledger is
-- changed or removed.
begin;
select plan(46);

-- ── fixtures ─────────────────────────────────────────────────────────────────
select public.provision_tenant('test-audit333b-a', 'Audit 333b A', 'owner@audit333b-a.test');
select id as tenant_id from public.tenant where slug = 'test-audit333b-a' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select public.provision_tenant('test-audit333b-z', 'Audit 333b Z', 'owner@audit333b-z.test');
select id as tenant_z from public.tenant where slug = 'test-audit333b-z' \gset
select id as campus_z from public.campus where tenant_id = :'tenant_z' \gset

select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as hr_uid \gset
select gen_random_uuid() as t1_uid \gset
insert into auth.users (id, email, aud, role, encrypted_password) values
  (:'owner_uid', 'o@audit333b-a.test', 'authenticated', 'authenticated', 'x'),
  (:'hr_uid', 'h@audit333b-a.test', 'authenticated', 'authenticated', 'x'),
  (:'t1_uid', 't1@audit333b-a.test', 'authenticated', 'authenticated', 'x');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Olivia Owner'), (:'hr_uid', :'tenant_id', 'hr_manager', 'Hina HR'),
  (:'t1_uid', :'tenant_id', 'subject_teacher', 'Tariq Teacher');
insert into public.user_campus (user_id, tenant_id, campus_id)
select u, :'tenant_id'::uuid, :'campus_id'::uuid from unnest(array[:'hr_uid', :'t1_uid']::uuid[]) u;
insert into public.staff (tenant_id, campus_id, user_id, employee_code, cnic, gender, full_name, employment_status, doj) values
  (:'tenant_id', :'campus_id', :'t1_uid', 'L33-1', '42101-4444444-1', 'male', 'Tariq Teacher', 'active', '2024-04-01'),
  (:'tenant_id', :'campus_id', null, 'L33-2', '42101-4444444-2', 'female', 'Tania Teacher', 'active', '2024-04-01'),
  (:'tenant_id', :'campus_id', null, 'L33-3', '42101-4444444-3', 'male', 'Gone Teacher', 'exited', '2024-04-01');
select id as s1 from public.staff where tenant_id = :'tenant_id' and employee_code = 'L33-1' \gset
select id as s2 from public.staff where tenant_id = :'tenant_id' and employee_code = 'L33-2' \gset
select id as s3 from public.staff where tenant_id = :'tenant_id' and employee_code = 'L33-3' \gset
insert into public.staff (tenant_id, campus_id, employee_code, cnic, gender, full_name, doj)
values (:'tenant_z', :'campus_z', 'Z33-1', '42101-4444444-9', 'male', 'Zed Teacher', '2024-04-01') returning id as sz \gset

select json_build_object('sub', :'owner_uid', 'tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text as owner_claims \gset
select json_build_object('sub', :'hr_uid', 'tenant_id', :'tenant_id', 'app_role', 'hr_manager', 'campus_ids', json_build_array(:'campus_id'))::text as hr_claims \gset
select json_build_object('sub', :'t1_uid', 'tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'campus_id'))::text as t1_claims \gset

-- ── 1. setting up standard leave gives this year's leave, once ───────────────
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.initialize_school_leave_policies() as init1 \gset
select is((:'init1'::jsonb ->> 'leave_types_created')::int, 5, 'the five standard leave types are created');
select is((:'init1'::jsonb ->> 'grants_written')::int, 6, 'three yearly leave types are given to each of the two working employees');
select public.initialize_school_leave_policies() as init2 \gset
select is((:'init2'::jsonb ->> 'grants_written')::int, 0, 'pressing it again gives nothing a second time');
reset role;
select id as casual from public.leave_type where tenant_id = :'tenant_id' and code = 'CASUAL' \gset
select id as sick from public.leave_type where tenant_id = :'tenant_id' and code = 'SICK' \gset
select id as maternity from public.leave_type where tenant_id = :'tenant_id' and code = 'MATERNITY' \gset
select is((select string_agg(lt.code || ' ' || l.days::text || ' ' || l.period_key, ', ' order by lt.code)
             from public.leave_ledger l join public.leave_type lt on lt.id = l.leave_type_id where l.staff_id = :'s1'),
          'CASUAL 10.00 2026, SICK 8.00 2026, UNPAID 30.00 2026', 'each grant carries the year it is for');
select is((select count(*)::int from public.leave_ledger where staff_id = :'s3'), 0, 'someone who has left is given nothing');
select is((select count(*)::int from public.leave_ledger where staff_id = :'s2' and leave_type_id = :'maternity'), 0,
          'maternity leave is not given automatically');

-- ── 2. the ledger is append-only ─────────────────────────────────────────────
select throws_ok($$ update public.leave_ledger set days = 99 where entry_type = 'grant' $$, '42501', 'LEAVE_LEDGER_APPEND_ONLY',
                 'a leave entry cannot be changed, even by the database owner');
select throws_ok($$ delete from public.leave_ledger where entry_type = 'grant' $$, '42501', 'LEAVE_LEDGER_APPEND_ONLY',
                 'a leave entry cannot be removed');
select throws_ok(format($$ insert into public.leave_ledger (tenant_id, staff_id, leave_type_id, entry_type, days, period_key) values (%L, %L, %L, 'grant', 10, '2026') $$,
                        :'tenant_id', :'s1', :'casual'),
                 '23505', null, 'the same year cannot be given twice');

-- ── 3. changing a leave type's days writes the difference ────────────────────
set local role authenticated;
select set_config('request.jwt.claims', :'t1_claims', true);
select throws_ok(format($$ select public.update_school_leave_policy(%L, 'Casual Leave', 12, true) $$, :'casual'), '42501', 'FORBIDDEN',
                 'a teacher cannot change a leave type');
select set_config('request.jwt.claims', :'owner_claims', true);
select throws_ok(format($$ select public.update_school_leave_policy(%L, 'Casual Leave', -1, true) $$, :'casual'), '22023', 'DAYS_INVALID',
                 'days below zero are refused');
select throws_ok(format($$ select public.update_school_leave_policy(%L, 'Casual Leave', 12, true, null, true, true, -2) $$, :'casual'), '22023', 'CARRY_INVALID',
                 'a carry-over limit below zero is refused');
select lives_ok(format($$ select public.update_school_leave_policy(%L, 'Casual Leave', 12, true, null, true, true, 3) $$, :'casual'),
                'the owner raises casual leave from 10 to 12 and lets 3 days carry over');
reset role;
select is((select string_agg(days::text, ', ' order by created_at, days desc) from public.leave_ledger where staff_id = :'s1' and leave_type_id = :'casual'),
          '10.00, 2.00', 'the first grant still says 10; a second entry adds the 2');
select is((select carry_forward_cap_days from public.leave_type where id = :'casual'), 3.00, 'the carry-over limit is saved');
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.update_school_leave_policy(:'casual', 'Casual Leave', 9, true, null, true, true, 3);
select public.update_school_leave_policy(:'casual', 'Casual Leave', 20, true, null, true, false, 3);
reset role;
select is((select sum(days) from public.leave_ledger where staff_id = :'s1' and leave_type_id = :'casual'), 9.00,
          'lowering to 9 takes 3 back; a change saved without "apply to staff" leaves this year alone');
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.update_school_leave_policy(:'casual', 'Casual Leave', 11, true, null, true, true, 3);
reset role;
select is((select sum(days) from public.leave_ledger where staff_id = :'s1' and leave_type_id = :'casual'), 11.00,
          'the next change brings this year to the new figure from what was actually given');
select is((select count(*)::int from public.leave_ledger where staff_id = :'s1' and leave_type_id = :'casual'), 4,
          'every change is its own entry');

-- ── 4. a new employee is given leave by the nightly job ──────────────────────
insert into public.staff (tenant_id, campus_id, employee_code, cnic, gender, full_name, doj)
values (:'tenant_id', :'campus_id', 'L33-4', '42101-4444444-4', 'female', 'Nida New', '2026-12-01') returning id as s4 \gset
select ok(not has_function_privilege('authenticated', 'public.leave_year_run(date)', 'execute')
          and not has_function_privilege('authenticated', 'app.fn_leave_run_tenant(uuid, date, uuid)', 'execute'),
          'signed-in users cannot run the job themselves');
select public.leave_year_run('2026-12-11') as run1 \gset
select is((select string_agg(lt.code || ' ' || l.days::text, ', ' order by lt.code)
             from public.leave_ledger l join public.leave_type lt on lt.id = l.leave_type_id where l.staff_id = :'s4'),
          'CASUAL 11.00, SICK 8.00, UNPAID 30.00', 'the new employee receives the year''s leave at the current figures');
select is((public.leave_year_run('2026-12-12') ->> 'granted')::int, 0, 'the next night gives nothing more');
select is((select count(*)::int from public.leave_ledger where tenant_id = :'tenant_z'), 0, 'a school with no leave types is given nothing');

-- ── 5. the year ends ─────────────────────────────────────────────────────────
-- Tariq took 2 casual days in December and has asked for 1 day in January (not decided yet).
insert into public.leave_application (tenant_id, campus_id, staff_id, leave_type_id, from_date, to_date, working_days, status)
values (:'tenant_id', :'campus_id', :'s1', :'casual', '2026-12-14', '2026-12-15', 2, 'approved') returning id as app_dec \gset
insert into public.leave_application (tenant_id, campus_id, staff_id, leave_type_id, from_date, to_date, working_days, status)
values (:'tenant_id', :'campus_id', :'s1', :'casual', '2027-01-05', '2027-01-05', 1, 'pending') returning id as app_jan \gset
insert into public.leave_ledger (tenant_id, staff_id, leave_type_id, entry_type, days, reference_id) values
  (:'tenant_id', :'s1', :'casual', 'hold', -2, :'app_dec'), (:'tenant_id', :'s1', :'casual', 'hold_release', 2, :'app_dec'),
  (:'tenant_id', :'s1', :'casual', 'consumption', -2, :'app_dec'), (:'tenant_id', :'s1', :'casual', 'hold', -1, :'app_jan');
-- Tania took a casual day on 10 January, before the job had run for the new year.
insert into public.leave_ledger (tenant_id, staff_id, leave_type_id, entry_type, days, created_at)
values (:'tenant_id', :'s2', :'casual', 'consumption', -1, '2027-01-10 10:00:00+05');
-- Maternity leave is given by hand; someone who has left still has days on the books.
set local role authenticated;
select set_config('request.jwt.claims', :'hr_claims', true);
select public.fn_grant_leave_balance(:'s2', :'maternity', 90);
reset role;
insert into public.leave_ledger (tenant_id, staff_id, leave_type_id, entry_type, days) values (:'tenant_id', :'s3', :'casual', 'grant', 4);

select public.leave_year_run('2027-01-15') as run2 \gset
select is((select days::text || ' ' || period_key from public.leave_ledger where staff_id = :'s1' and leave_type_id = :'casual' and entry_type = 'lapse'),
          '-6.00 2026', 'of the 9 casual days unused on 31 December, 3 carry over and 6 lapse');
select is((select sum(days) from public.leave_ledger where staff_id = :'s1' and leave_type_id = :'casual'), 13.00,
          'the new balance is 3 carried + 11 for the new year - the day asked for in January');
select is((select days from public.leave_ledger where staff_id = :'s1' and leave_type_id = :'sick' and entry_type = 'lapse'), -8.00,
          'a leave type with no carry-over limit lapses in full');
select is((select sum(days) from public.leave_ledger where staff_id = :'s1' and leave_type_id = :'sick'), 8.00, 'and starts the year at its yearly days');
select is((select days from public.leave_ledger where staff_id = :'s2' and leave_type_id = :'casual' and entry_type = 'lapse'), -8.00,
          'a late run lapses only what was unused on 31 December, not the day taken since');
select is((select sum(days) from public.leave_ledger where staff_id = :'s2' and leave_type_id = :'casual'), 13.00,
          'the day taken in January counts against the new year');
select is((select sum(days) from public.leave_ledger where staff_id = :'s2' and leave_type_id = :'maternity'), 90.00,
          'leave given by hand does not lapse');
select is((select sum(days) from public.leave_ledger where staff_id = :'s3'), 4.00, 'the days of someone who has left are not touched');
select is((select string_agg(distinct period_key, ', ' order by period_key) from public.leave_ledger where staff_id = :'s4' and entry_type = 'grant'),
          '2026, 2027', 'everyone working has a grant for the new year');
select is(public.leave_year_run('2027-01-16') - 'run_date' - 'schools', '{"lapsed": 0, "granted": 0, "accrued": 0}'::jsonb,
          'running again changes nothing');

-- The January request is turned down: the day comes back into the new year.
insert into public.leave_ledger (tenant_id, staff_id, leave_type_id, entry_type, days, reference_id)
values (:'tenant_id', :'s1', :'casual', 'hold_release', 1, :'app_jan');
select is((select sum(days) from public.leave_ledger where staff_id = :'s1' and leave_type_id = :'casual'), 14.00,
          'a January request that is refused gives its day back to the new year');

-- ── 6. monthly leave ─────────────────────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.create_leave_type('EARNED', 'Earned Leave', 12, null, 'monthly_accrual', true, true, 5, null,
                                array['male', 'female', 'other'], array['permanent', 'contract', 'probation'], '2027-02-01') as earned \gset
reset role;
select public.leave_year_run('2027-03-20');
select is((select string_agg(period_key || ' ' || days::text, ', ' order by period_key) from public.leave_ledger where staff_id = :'s1' and leave_type_id = :'earned'),
          '2027-02 1.00, 2027-03 1.00', 'a monthly type adds a twelfth for each month since it began');
select is((public.leave_year_run('2027-03-21') ->> 'accrued')::int, 0, 'a month is added once');
select public.leave_year_run('2027-12-31');
select is((select sum(days) from public.leave_ledger where staff_id = :'s1' and leave_type_id = :'earned'), 11.00,
          'months the job missed in the current year are made up: February to December');
select public.leave_year_run('2028-01-01');
select is((select sum(days) from public.leave_ledger where staff_id = :'s1' and leave_type_id = :'earned'), 6.00,
          'at the next year end the monthly type keeps its carry-over limit (5) and adds January');

-- ── 7. a new leave type with a carry-over limit ──────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select (public.create_custom_leave_policy('STUDY', 'Study Leave', 5, true, null, true, 2) ->> 'id')::uuid as study \gset
reset role;
select is((select carry_forward_cap_days from public.leave_type where id = :'study'), 2.00, 'a new leave type saves its carry-over limit');
select is((select count(*)::int from public.leave_ledger where leave_type_id = :'study' and entry_type = 'grant' and period_key is not null), 3,
          'and is given at once to the three people working');
set local role authenticated;
select set_config('request.jwt.claims', :'t1_claims', true);
select throws_ok($$ select public.create_custom_leave_policy('X1', 'X', 5) $$, '42501', 'FORBIDDEN', 'a teacher cannot add a leave type');
reset role;

-- ── 8. schools that are suspended are skipped; the job is on the list ────────
insert into public.leave_type (tenant_id, code, name_en, entitlement_days, effective_from) values (:'tenant_z', 'CASUAL', 'Casual Leave', 10, '2026-01-01');
update public.tenant set status = 'suspended' where id = :'tenant_z';
select public.leave_year_run('2026-12-11');
select is((select count(*)::int from public.leave_ledger where tenant_id = :'tenant_z'), 0, 'a suspended school is given nothing');
update public.tenant set status = 'active' where id = :'tenant_z';
select public.leave_year_run('2026-12-11');
select is((select string_agg(days::text || ' ' || period_key, ', ') from public.leave_ledger where staff_id = :'sz'), '10.00 2026',
          'once it is active again its staff receive the year''s leave');
select is((select schedule || ' | ' || effect || ' | ' || enabled::text from app.scheduled_job where jobname = 'leave_year_and_accrual'),
          '20 19 * * * | record | false', 'the job runs every night at 00:20 Pakistan time, once the school switches it on');
select is((select command from app.scheduled_job where jobname = 'leave_year_and_accrual'), 'select public.leave_year_run();', 'and calls the yearly run');

-- ── 9. the employee is removed: the entries go with them ─────────────────────
select lives_ok(format($$ delete from public.staff where id = %L $$, :'s4'), 'deleting an employee still removes their leave entries');
select is((select count(*)::int from public.leave_ledger where staff_id = :'s4'), 0, 'none are left behind');

select * from finish();
rollback;
