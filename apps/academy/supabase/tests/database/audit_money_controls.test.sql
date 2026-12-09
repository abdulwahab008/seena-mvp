-- pgTAP tests for audit step 0.2 (ACADEMY_AUDIT.md: SEC-04, SEC-05, FIN-02).
--
-- Each block repeats what the audit did with an ordinary staff login and expects it to be refused,
-- then checks that the legitimate path still works.
begin;
select plan(45);

-- ── fixtures, as the database owner ──────────────────────────────────────────
select public.provision_tenant('test-audit02-a', 'Audit Two A', 'owner@audit02-a.test');
select id as tenant_a from public.tenant where slug = 'test-audit02-a' \gset
select id as campus_a from public.campus where tenant_id = :'tenant_a' limit 1 \gset
select id as session_a from public.academic_session where tenant_id = :'tenant_a' limit 1 \gset
select id as class_a from public.class_level where tenant_id = :'tenant_a' order by name_en limit 1 \gset

select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as clerk_uid \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role) values
  (:'owner_uid', 'head@audit02-a.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'clerk_uid', 'clerk@audit02-a.test', 'x', now(), 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_a', 'owner', 'Head A'),
  (:'clerk_uid', :'tenant_a', 'accountant', 'Clerk A');

select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_a', 'app_role', 'owner',
  'campus_ids', json_build_array(:'campus_a'), 'sub', :'owner_uid')::text, true);
select public.create_section(:'campus_a'::uuid, :'session_a'::uuid, :'class_a'::uuid, 'Audit-2A', 40) as section_a \gset
select public.create_student(:'campus_a'::uuid, 'Ledger Child', '2012-01-01'::date, 'male') as student_a \gset
select public.enrol_student(:'section_a'::uuid, :'student_a'::uuid) as enrol_a \gset
select set_config('request.jwt.claims', '', true);

insert into public.staff (tenant_id, campus_id, employee_code, full_name, gender, id_document_type, cnic, doj, employment_status)
values (:'tenant_a', :'campus_a', 'EMP-AUD2', 'Payroll Person', 'male', 'cnic', '35201-7777777-7', '2026-01-01', 'active')
returning id as staff_a \gset
insert into public.employee_salary_structure (tenant_id, campus_id, staff_id, validity, basic_paisa)
values (:'tenant_a', :'campus_a', :'staff_a', daterange('2026-01-01', '2026-12-31', '[]'), 8000000);
select public.generate_payroll_run(:'campus_a'::uuid, '2026-08-01'::date) as run_a \gset
select id as line_a from public.payroll_run_line where payroll_run_id = :'run_a' limit 1 \gset
insert into public.staff_loan (tenant_id, campus_id, staff_id, loan_type, principal_paisa, installment_paisa, disbursed_at, repayment_start_month, status)
values (:'tenant_a', :'campus_a', :'staff_a', 'loan', 10000000, 1000000, '2026-08-01', '2026-08-01', 'active')
returning id as loan_a \gset

-- ── grants ───────────────────────────────────────────────────────────────────
select ok(
  not has_function_privilege('authenticated', 'app.fn_post_ledger_entry(uuid, public.fee_ledger_entry_type, bigint, public.fee_ledger_direction, uuid, date, text, uuid, text)'::regprocedure, 'execute')
  and not has_function_privilege('anon', 'app.fn_post_ledger_entry(uuid, public.fee_ledger_entry_type, bigint, public.fee_ledger_direction, uuid, date, text, uuid, text)'::regprocedure, 'execute'),
  'SEC-05: the ledger engine cannot be called from the API'
);
select ok(
  not has_function_privilege('anon', 'public.post_ledger_entry(uuid, public.fee_ledger_entry_type, bigint, public.fee_ledger_direction, uuid, date, text, uuid, text)'::regprocedure, 'execute'),
  'SEC-05: the ledger form''s function cannot be run signed out'
);
select is(
  (select string_agg(n.nspname || '.' || p.proname, ', ')
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app') and p.prokind = 'f' and p.prosrc like '%public.post_ledger_entry(%'),
  null,
  'SEC-05: no function inside the database posts through the form''s door (use app.fn_post_ledger_entry)'
);
select is(
  (select array_agg(t.name order by t.name)
     from unnest(array['payroll_run', 'payroll_run_line', 'payroll_run_line_component', 'payroll_adjustment']) as t(name)
    where has_table_privilege('authenticated', 'public.' || t.name, 'insert')
       or has_table_privilege('authenticated', 'public.' || t.name, 'update')
       or has_table_privilege('authenticated', 'public.' || t.name, 'delete')),
  null,
  'FIN-02: no signed-in user holds a write grant on the payroll run tables'
);
select ok(
  not has_table_privilege('authenticated', 'public.staff_loan', 'update')
  and not has_table_privilege('authenticated', 'public.staff_loan', 'delete')
  and not has_table_privilege('authenticated', 'public.staff_loan_recovery', 'update')
  and not has_table_privilege('authenticated', 'public.staff_loan_recovery', 'delete'),
  'FIN-02: a loan and its recoveries cannot be edited or deleted by a signed-in user'
);

-- ── the accountant ───────────────────────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'clerk_uid', 'tenant_id', :'tenant_a',
  'app_role', 'accountant', 'campus_ids', json_build_array(:'campus_a'))::text, true);

select lives_ok(format($$ select public.post_ledger_entry(%L, 'charge', 850000, 'debit') $$, :'enrol_a'), 'the accountant can still add a charge by hand');
select is(public.student_balance(:'enrol_a'::uuid), 850000::bigint, 'and the family owes it');
select throws_ok(format($$ select public.post_ledger_entry(%L, 'write_off', 850000, 'credit') $$, :'enrol_a'), '42501', 'FORBIDDEN', 'SEC-05: the accountant cannot write the dues off by hand');
select throws_ok(format($$ select public.post_ledger_entry(%L, 'write_off', 850000, 'credit', p_reason => 'a long enough reason for this') $$, :'enrol_a'), '42501', 'FORBIDDEN', 'SEC-05: not even with a reason');
select throws_ok(format($$ select public.post_ledger_entry(%L, 'adjustment', 850000, 'credit') $$, :'enrol_a'), '42501', 'FORBIDDEN', 'SEC-05: nor post a credit adjustment');
select throws_ok(format($$ select public.post_ledger_entry(%L, 'concession', 850000, 'credit') $$, :'enrol_a'), '42501', 'FORBIDDEN', 'SEC-05: nor a concession');
select throws_ok(format($$ select public.post_ledger_entry(%L, 'payment', 850000, 'credit') $$, :'enrol_a'), '42501', 'FORBIDDEN', 'SEC-05: nor a payment with no receipt');
select throws_ok(format($$ select public.post_ledger_entry(%L, 'refund', 850000, 'debit') $$, :'enrol_a'), '42501', 'FORBIDDEN', 'SEC-05: nor a refund');
select throws_ok(format($$ select public.post_ledger_entry(%L, 'charge', 1000, 'debit', null, current_date, 'fee_payment', gen_random_uuid()) $$, :'enrol_a'), '55000', 'LEDGER_SOURCE_RESERVED', 'SEC-05: nor pass an entry off as one a money flow posted');
select throws_ok(format($$ select app.fn_post_ledger_entry(%L, 'write_off', 850000, 'credit') $$, :'enrol_a'), '42501', null, 'SEC-05: nor reach the engine directly');
select throws_ok(format($$ select public.record_payment(%L, 850000, 'adjustment', 'cleared by the clerk') $$, :'enrol_a'), '42501', 'FORBIDDEN', 'SEC-05: the accountant cannot record an "adjustment" payment');
select throws_ok(format($$ insert into public.fee_payment (tenant_id, campus_id, enrolment_id, amount_paisa, mode, reference_no) values (%L, %L, %L, 850000, 'adjustment', 'cleared by the clerk') $$, :'tenant_a', :'campus_a', :'enrol_a'), '42501', null, 'SEC-05: nor write one straight into the table');
select is(public.student_balance(:'enrol_a'::uuid), 850000::bigint, 'SEC-05: after all of that the family still owes the full charge');
select lives_ok(format($$ select public.record_payment(%L, 350000, 'cash') $$, :'enrol_a'), 'the accountant can still take a cash payment');
select is(public.student_balance(:'enrol_a'::uuid), 500000::bigint, 'and the balance falls by what was paid');

select throws_ok(format($$ select public.top_up_comm_wallet(%L, 200000000) $$, :'tenant_a'), '42501', 'FORBIDDEN', 'SEC-04: the accountant cannot add credit to the messaging wallet');

select throws_ok(format($$ insert into public.payroll_run (tenant_id, campus_id, period_month) values (%L, %L, '2026-09-01') $$, :'tenant_a', :'campus_a'), '42501', null, 'FIN-02: the accountant cannot write a payroll run by hand');
select throws_ok(format($$ update public.payroll_run set status = 'locked', approved_at = now() where id = %L $$, :'run_a'), '42501', null, 'FIN-02: nor approve and lock one by editing the row');
select throws_ok(format($$ update public.payroll_run_line set net_paisa = 99999999 where id = %L $$, :'line_a'), '42501', null, 'FIN-02: nor change someone''s net pay');
select throws_ok(format($$ delete from public.payroll_run_line where id = %L $$, :'line_a'), '42501', null, 'FIN-02: nor delete a pay line');
select throws_ok(format($$ insert into public.payroll_adjustment (line_id, amount_paisa) values (%L, 5000000) $$, :'line_a'), '42501', null, 'FIN-02: nor add a pay adjustment by hand');
select throws_ok(format($$ update public.staff_loan set total_repaid_paisa = principal_paisa where id = %L $$, :'loan_a'), '42501', null, 'FIN-02: nor mark a loan repaid by editing it');
select throws_ok(format($$ delete from public.staff_loan where id = %L $$, :'loan_a'), '42501', null, 'FIN-02: nor delete a loan');
select throws_ok(format($$ insert into public.staff_loan (tenant_id, campus_id, staff_id, loan_type, principal_paisa, installment_paisa, disbursed_at, repayment_start_month, status, total_repaid_paisa)
  values (%L, %L, %L, 'loan', 500000, 100000, '2026-09-01', '2026-09-01', 'active', 500000) $$, :'tenant_a', :'campus_a', :'staff_a'), '42501', null, 'FIN-02: nor create a loan that is already marked repaid');
select is((select count(*)::int from public.payroll_run where id = :'run_a'), 1, 'payroll staff can still read the run');
select lives_ok(format($$ insert into public.staff_loan (tenant_id, campus_id, staff_id, loan_type, principal_paisa, installment_paisa, disbursed_at, repayment_start_month, status)
  values (%L, %L, %L, 'loan', 500000, 100000, '2026-09-01', '2026-09-01', 'active') $$, :'tenant_a', :'campus_a', :'staff_a'), 'and can still record a new loan from the Loans screen');
select lives_ok(format($$ insert into public.staff_loan_recovery (loan_id, amount_paisa, notes) values (%L, 100000, 'paid in cash') $$, :'loan_a'), 'and a manual recovery against a loan');
select lives_ok(format($$ select public.fn_submit_payroll_for_approval(%L) $$, :'run_a'), 'and still submits a run for approval through the function');
select throws_ok(format($$ select public.fn_approve_payroll_run(%L) $$, :'run_a'), '42501', null, 'while approval stays with the owner');
reset role;

select is((select status::text from public.payroll_run where id = :'run_a'), 'pending_approval', 'FIN-02: the run was not locked behind the owner''s back');
select is((select total_repaid_paisa from public.staff_loan where id = :'loan_a'), 100000::bigint, 'FIN-02: the loan shows only the recovery that was really recorded');
select is((select balance_paisa from public.tenant_comm_wallet where tenant_id = :'tenant_a'), null, 'SEC-04: the wallet was not credited');

-- ── the owner ────────────────────────────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'owner_uid', 'tenant_id', :'tenant_a',
  'app_role', 'owner', 'campus_ids', json_build_array(:'campus_a'))::text, true);

select throws_ok(format($$ select public.post_ledger_entry(%L, 'adjustment', 100000, 'credit') $$, :'enrol_a'), '23514', 'REASON_TOO_SHORT', 'SEC-05: even the owner must say why a credit is posted');
select throws_ok(format($$ select public.post_ledger_entry(%L, 'adjustment', 100000, 'credit', p_reason => 'too short') $$, :'enrol_a'), '23514', 'REASON_TOO_SHORT', 'SEC-05: in at least 15 characters');
select lives_ok(format($$ select public.post_ledger_entry(%L, 'adjustment', 100000, 'credit', p_reason => 'charged twice for the lab fee') $$, :'enrol_a'), 'the owner can post a credit with a reason');
select is((select reason from public.fee_ledger where enrolment_id = :'enrol_a' and entry_type = 'adjustment' and direction = 'credit'), 'charged twice for the lab fee', 'and the reason is kept on the ledger line');
select throws_ok(format($$ select public.record_payment(%L, 100000, 'adjustment', 'short') $$, :'enrol_a'), '23514', 'ADJUSTMENT_NEEDS_REASON', 'SEC-05: an adjustment payment needs its reason too');
select lives_ok(format($$ select public.record_payment(%L, 100000, 'adjustment', 'fee waived for the flood week') $$, :'enrol_a'), 'the owner can record an adjustment payment with a reason');
select is(public.student_balance(:'enrol_a'::uuid), 300000::bigint, 'the balance reflects the owner''s two entries');
select is(public.top_up_comm_wallet(:'tenant_a'::uuid, 500000), 500000::bigint, 'SEC-04: the owner can top up the school''s messaging wallet');
reset role;

select * from finish();
rollback;
