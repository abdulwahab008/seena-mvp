-- Opening balances: what each student owed in the old system becomes one unpaid "Previous dues" challan.
begin;
select plan(10);

select public.provision_tenant('test-opening-bal', 'Opening Balance Co', 'owner@openingbal.test');
select id as tenant_id from public.tenant where slug = 'test-opening-bal' \gset
select id as class1_id from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
insert into public.academic_session (tenant_id, campus_id, name, starts_on, ends_on, status)
values (:'tenant_id', null, 'Balance Session', current_date - 60, current_date + 300, 'active') returning id as session_id \gset
insert into public.campus (tenant_id, name, code) values (:'tenant_id', 'Campus OB', 'OB') returning id as campus_id \gset
insert into public.class_section (tenant_id, campus_id, session_id, class_level_id, name, capacity)
values (:'tenant_id', :'campus_id', :'session_id', :'class1_id', 'A', 40) returning id as section_id \gset
insert into public.student (tenant_id, campus_id, gr_number, name_en, father_name_en, dob, gender)
values (:'tenant_id', :'campus_id', 'OB-1', 'Ayesha', 'Imran', '2016-04-12', 'female') returning id as student_id \gset
insert into public.enrolment (tenant_id, campus_id, session_id, student_id, class_level_id, section_id)
values (:'tenant_id', :'campus_id', :'session_id', :'student_id', :'class1_id', :'section_id') returning id as enrolment_id \gset

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select throws_ok(format($$ select public.import_opening_balances(%L, %L, current_date, '[]') $$, :'campus_id', :'session_id'), '42501', null, 'a teacher cannot bring balances over');

select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'accountant', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select public.import_opening_balances(:'campus_id'::uuid, :'session_id'::uuid, '2026-12-01',
  '[{"row": 2, "gr_number": "OB-1", "amount_paisa": 1250000}, {"row": 3, "gr_number": "NOPE", "amount_paisa": 500}, {"row": 4, "gr_number": "OB-1", "amount_paisa": 0}]') as check_run \gset
select is((:'check_run'::jsonb ->> 'ready')::int, 1, 'the check finds one row ready');
select is(:'check_run'::jsonb -> 'failed', '[{"row": 3, "code": "STUDENT_NOT_FOUND", "gr_number": "NOPE"}, {"row": 4, "code": "AMOUNT_INVALID", "gr_number": "OB-1"}]'::jsonb, 'and names the rows it cannot take, and why');
select is((select count(*)::int from public.fee_challan where enrolment_id = :'enrolment_id'), 0, 'checking writes nothing');

select public.import_opening_balances(:'campus_id'::uuid, :'session_id'::uuid, '2026-12-01', '[{"row": 2, "gr_number": "OB-1", "amount_paisa": 1250000}]', true) as done \gset
select is((:'done'::jsonb ->> 'total_paisa')::bigint, 1250000::bigint, 'the import reports the total brought over');
select is(
  (select status::text || ' ' || net_paisa || ' ' || billing_period from public.fee_challan where enrolment_id = :'enrolment_id'),
  'unpaid 1250000 2026-11-01', 'one unpaid challan for the month before the switch-over');
select is(
  (select h.code from public.fee_challan_line l join public.fee_head h on h.id = l.fee_head_id join public.fee_challan c on c.id = l.challan_id where c.enrolment_id = :'enrolment_id'),
  'PREV_DUES', 'billed as Previous dues');
select is(public.outstanding_balance_as_of(:'enrolment_id'::uuid), 1250000::bigint, 'and the student now owes it, so the next challan carries it as arrears');

select is(
  public.import_opening_balances(:'campus_id'::uuid, :'session_id'::uuid, '2026-12-01', '[{"row": 2, "gr_number": "OB-1", "amount_paisa": 100}]', true) -> 'failed' -> 0 ->> 'code',
  'ALREADY_HAS_OPENING_BALANCE', 'uploading the file again does not bill anyone twice');
select is(public.outstanding_balance_as_of(:'enrolment_id'::uuid), 1250000::bigint, 'the balance is unchanged');

select * from finish();
rollback;
