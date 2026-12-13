-- pgTAP tests for audit step 3.33b (ACADEMY_AUDIT.md: HR-23).
--
-- The report builder has a set of data with the student, the class and the balance together.
begin;
select plan(17);

select public.provision_tenant('test-audit333b-b', 'Audit 333b B', 'owner@audit333b-b.test');
select id as tenant_id from public.tenant where slug = 'test-audit333b-b' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as class1 from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
select id as class2 from public.class_level where tenant_id = :'tenant_id' and code = '2' \gset
select public.provision_tenant('test-audit333b-c', 'Audit 333b C', 'owner@audit333b-c.test');
select id as tenant_c from public.tenant where slug = 'test-audit333b-c' \gset

select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as acct_uid \gset
select gen_random_uuid() as teacher_uid \gset
select gen_random_uuid() as owner_c_uid \gset
insert into auth.users (id, email, aud, role, encrypted_password) values
  (:'owner_uid', 'o@audit333b-b.test', 'authenticated', 'authenticated', 'x'), (:'acct_uid', 'a@audit333b-b.test', 'authenticated', 'authenticated', 'x'),
  (:'teacher_uid', 't@audit333b-b.test', 'authenticated', 'authenticated', 'x'), (:'owner_c_uid', 'o@audit333b-c.test', 'authenticated', 'authenticated', 'x');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Olivia Owner'), (:'acct_uid', :'tenant_id', 'accountant', 'Asad Accountant'),
  (:'teacher_uid', :'tenant_id', 'subject_teacher', 'Tariq Teacher'), (:'owner_c_uid', :'tenant_c', 'owner', 'Other Owner');
insert into public.user_campus (user_id, tenant_id, campus_id) values (:'acct_uid', :'tenant_id', :'campus_id'), (:'teacher_uid', :'tenant_id', :'campus_id');
select json_build_object('sub', :'owner_uid', 'tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text as owner_claims \gset
select json_build_object('sub', :'acct_uid', 'tenant_id', :'tenant_id', 'app_role', 'accountant', 'campus_ids', json_build_array(:'campus_id'))::text as acct_claims \gset
select json_build_object('sub', :'teacher_uid', 'tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'campus_id'))::text as teacher_claims \gset
select json_build_object('sub', :'owner_c_uid', 'tenant_id', :'tenant_c', 'app_role', 'owner')::text as owner_c_claims \gset

-- Two students in class 1 and one in class 2.
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'class1'::uuid, 'A', 30) as sec1 \gset
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'class2'::uuid, 'A', 30) as sec2 \gset
select public.create_student(:'campus_id'::uuid, 'Ayesha Khan', '2015-01-01'::date, 'female') as st1 \gset
select public.create_student(:'campus_id'::uuid, 'Bilal Ahmed', '2015-02-02'::date, 'male') as st2 \gset
select public.create_student(:'campus_id'::uuid, 'Sana Tariq', '2014-03-03'::date, 'female') as st3 \gset
select public.enrol_student(:'sec1'::uuid, :'st1'::uuid) as enr1 \gset
select public.enrol_student(:'sec1'::uuid, :'st2'::uuid) as enr2 \gset
select public.enrol_student(:'sec2'::uuid, :'st3'::uuid) as enr3 \gset
reset role;
select gr_number as gr1 from public.student where id = :'st1' \gset
select gr_number as gr2 from public.student where id = :'st2' \gset
insert into public.guardian (tenant_id, name_en, cnic, phone_e164) values (:'tenant_id', 'Khan Senior', '35202-5555555-1', '+923005555555') returning id as g1 \gset
insert into public.student_guardian (tenant_id, student_id, guardian_id, relationship, is_primary, receives_billing) values (:'tenant_id', :'st1', :'g1', 'father', true, true);

-- Ayesha: charged 5,000 and 3,000, paid 2,000; one unpaid challan due 10 days ago, and a deleted challan whose charge does not count.
insert into public.fee_challan (tenant_id, campus_id, enrolment_id, session_id, student_id, billing_period, challan_no, issue_date, due_date, gross_paisa, concession_paisa, arrears_paisa, net_paisa, status)
values (:'tenant_id', :'campus_id', :'enr1', :'session_id', :'st1', '2026-11-01', 'CH-B-0001', current_date - 30, current_date - 10, 500000, 0, 0, 500000, 'part_paid') returning id as ch1 \gset
insert into public.fee_challan (tenant_id, campus_id, enrolment_id, session_id, student_id, billing_period, challan_no, issue_date, due_date, gross_paisa, concession_paisa, arrears_paisa, net_paisa, status, deleted_at)
values (:'tenant_id', :'campus_id', :'enr1', :'session_id', :'st1', '2026-10-01', 'CH-B-0000', current_date - 60, current_date - 40, 900000, 0, 0, 900000, 'unpaid', now()) returning id as ch_del \gset
insert into public.fee_ledger (tenant_id, campus_id, enrolment_id, session_id, entry_type, amount_paisa, direction, value_date, challan_id) values
  (:'tenant_id', :'campus_id', :'enr1', :'session_id', 'charge', 500000, 'debit', current_date - 30, :'ch1'),
  (:'tenant_id', :'campus_id', :'enr1', :'session_id', 'charge', 900000, 'debit', current_date - 60, :'ch_del');
insert into public.fee_ledger (tenant_id, campus_id, enrolment_id, session_id, entry_type, amount_paisa, direction, value_date) values
  (:'tenant_id', :'campus_id', :'enr1', :'session_id', 'charge', 300000, 'debit', current_date - 5),
  (:'tenant_id', :'campus_id', :'enr1', :'session_id', 'payment', 200000, 'credit', current_date - 3),
  -- Bilal paid more than he was charged; Sana has no entries at all.
  (:'tenant_id', :'campus_id', :'enr2', :'session_id', 'charge', 400000, 'debit', current_date - 30),
  (:'tenant_id', :'campus_id', :'enr2', :'session_id', 'payment', 450000, 'credit', current_date - 20);

-- ── 1. the set of data ───────────────────────────────────────────────────────
select is((select reloptions::text like '%security_invoker=true%' from pg_class where oid = 'public.v_ds_student_balance'::regclass), true,
          'the view reads with the caller''s own rights');
select ok(not has_table_privilege('anon', 'public.v_ds_student_balance', 'select'), 'a visitor cannot read it');
select is((select allowed_roles from public.report_dataset where dataset_key = 'ds_student_balance'), array['owner', 'super_admin', 'principal', 'accountant'],
          'it is offered to the roles that handle fees');

-- ── 2. student, class and balance in one report ──────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', :'acct_claims', true);
select ok(exists (select 1 from public.fn_report_datasets() d where d.dataset_key = 'ds_student_balance'), 'the accountant sees Student Balances in the report builder');
select is((select count(*)::int from public.fn_report_columns('ds_student_balance') where key = 'guardian_phone'), 0, 'without the guardian phone column');
select public.fn_preview_report('ds_student_balance',
  '{"columns":["student_name","class_name","section_name","charged_paisa","credited_paisa","balance_paisa","unpaid_challans","oldest_due_date"],"order_by":[{"column":"balance_paisa","dir":"desc"}]}'::jsonb) as p1 \gset
select is(jsonb_array_length(:'p1'::jsonb -> 'rows'), 3, 'one row for each of the three students');
select is(:'p1'::jsonb -> 'rows' -> 0 ->> 'student_name', 'Ayesha Khan', 'the student who owes most comes first');
select is((:'p1'::jsonb -> 'rows' -> 0 ->> 'charged_paisa')::bigint || ' / ' || (:'p1'::jsonb -> 'rows' -> 0 ->> 'credited_paisa')::bigint || ' / ' || (:'p1'::jsonb -> 'rows' -> 0 ->> 'balance_paisa')::bigint,
          '800000 / 200000 / 600000', 'charged 8,000, paid 2,000, 6,000 due; the deleted challan is left out');
select is((:'p1'::jsonb -> 'rows' -> 0 ->> 'balance_paisa')::bigint, public.student_balance(:'enr1'::uuid), 'the balance is the same figure the fee screens show');
select is((:'p1'::jsonb -> 'rows' -> 0 ->> 'unpaid_challans')::int || ' ' || (:'p1'::jsonb -> 'rows' -> 0 ->> 'oldest_due_date'),
          '1 ' || (current_date - 10)::text, 'with the count of unpaid challans and the oldest due date');
select is((:'p1'::jsonb -> 'rows' -> 1 ->> 'student_name') || ' ' || (:'p1'::jsonb -> 'rows' -> 1 ->> 'balance_paisa'), 'Sana Tariq 0', 'a student with no entries shows a balance of zero');
select is((:'p1'::jsonb -> 'rows' -> 2 ->> 'student_name') || ' ' || (:'p1'::jsonb -> 'rows' -> 2 ->> 'balance_paisa'), 'Bilal Ahmed -50000', 'a student in credit shows a negative balance');

-- ── 3. totals by class, and only those who owe ───────────────────────────────
select public.fn_preview_report('ds_student_balance',
  '{"group_by":["class_name"],"measures":[{"fn":"sum","column":"balance_paisa"}],"order_by":[{"column":"class_name"}]}'::jsonb) as p2 \gset
select is((:'p2'::jsonb -> 'rows' -> 0 ->> 'row_count')::int || ' students, ' || (:'p2'::jsonb -> 'rows' -> 0 ->> 'sum_balance_paisa')::bigint,
          '2 students, 550000', 'grouped by class: two students in the first class owe 5,500 between them');
select is(jsonb_array_length(public.fn_preview_report('ds_student_balance',
            '{"columns":["gr_number","student_name","class_name","balance_paisa"],"filters":[{"column":"balance_paisa","op":"gt","value":"0"}]}'::jsonb) -> 'rows'), 1,
          'a filter on the balance lists only those who owe');

-- ── 4. who cannot ────────────────────────────────────────────────────────────
select set_config('request.jwt.claims', :'teacher_claims', true);
select throws_ok($$ select public.fn_preview_report('ds_student_balance', '{"columns":["student_name","balance_paisa"]}'::jsonb) $$, '42501', 'DATASET_NOT_AVAILABLE',
                 'a teacher cannot build a report on balances');
select is((select count(*)::int from public.v_ds_student_balance where balance_paisa <> 0), 0, 'and reading the view directly shows a teacher no balances');
select set_config('request.jwt.claims', :'owner_c_claims', true);
select is((select count(*)::int from public.v_ds_student_balance), 0, 'another school sees none of these rows');
reset role;

select * from finish();
rollback;
