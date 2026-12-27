-- pgTAP tests for audit step 1.14: payroll and leave correctness.
--   HR-05   unpaid leave across two months is deducted once, in the month each day falls in
--   FIN-06  a loan instalment is recovered only as far as the month's pay covers it
--   FIN-07  a locked payroll run can be marked paid, and the accounts follow
--   HR-04   approved leave cannot be cancelled by the employee once it has started
begin;
select plan(39);

select public.provision_tenant('test-pay-leave', 'Pay Leave Co', 'owner@payleave.test');
select id as tenant_id from public.tenant where slug = 'test-pay-leave' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset

-- people: an owner, an accountant, and three members of staff (one with a login)
select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as acct_uid \gset
select gen_random_uuid() as teacher_uid \gset
insert into auth.users (id, email, aud, role, encrypted_password) values
  (:'owner_uid', 'o@payleave.test', 'authenticated', 'authenticated', 'x'),
  (:'acct_uid', 'a@payleave.test', 'authenticated', 'authenticated', 'x'),
  (:'teacher_uid', 't@payleave.test', 'authenticated', 'authenticated', 'x');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Pay Owner'),
  (:'acct_uid', :'tenant_id', 'accountant', 'Pay Accountant'),
  (:'teacher_uid', :'tenant_id', 'subject_teacher', 'Leave Teacher');

insert into public.staff (tenant_id, campus_id, employee_code, full_name, gender, id_document_type, cnic, doj, employment_status)
values (:'tenant_id', :'campus_id', 'PL-001', 'Well Paid', 'male', 'cnic', '35201-1111111-1', '2026-01-01', 'active') returning id as s1 \gset
insert into public.staff (tenant_id, campus_id, employee_code, full_name, gender, id_document_type, cnic, doj, employment_status)
values (:'tenant_id', :'campus_id', 'PL-002', 'Small Pay Big Loan', 'female', 'cnic', '35201-2222222-2', '2026-01-01', 'active') returning id as s2 \gset
insert into public.staff (tenant_id, campus_id, employee_code, full_name, gender, id_document_type, cnic, doj, employment_status, user_id)
values (:'tenant_id', :'campus_id', 'PL-003', 'Leave Teacher', 'female', 'cnic', '35201-3333333-3', '2026-01-01', 'active', :'teacher_uid') returning id as s3 \gset

insert into public.employee_salary_structure (tenant_id, campus_id, staff_id, validity, basic_paisa) values
  (:'tenant_id', :'campus_id', :'s1', daterange('2026-01-01', '2027-12-31', '[]'), 7800000),
  (:'tenant_id', :'campus_id', :'s2', daterange('2026-01-01', '2027-12-31', '[]'), 2000000);

select json_build_object('sub', :'owner_uid', 'tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text as owner_claims \gset
select json_build_object('sub', :'acct_uid', 'tenant_id', :'tenant_id', 'app_role', 'accountant', 'campus_ids', json_build_array(:'campus_id'))::text as acct_claims \gset
select json_build_object('sub', :'teacher_uid', 'tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'campus_id'))::text as teacher_claims \gset

-- ── HR-05: unpaid leave from 28 September to 3 October ────────────────────────────────────────
insert into public.leave_type (tenant_id, code, name_en, entitlement_days, is_paid)
values (:'tenant_id', 'LWP-T', 'Leave without pay', 0, false) returning id as unpaid_type \gset
select app.working_days_between_unscoped(:'tenant_id'::uuid, :'campus_id'::uuid, '2026-09-28', '2026-10-03') as days_all \gset
select app.working_days_between_unscoped(:'tenant_id'::uuid, :'campus_id'::uuid, '2026-09-28', '2026-09-30') as days_sep \gset
select app.working_days_between_unscoped(:'tenant_id'::uuid, :'campus_id'::uuid, '2026-10-01', '2026-10-03') as days_oct \gset
insert into public.leave_application (tenant_id, campus_id, staff_id, leave_type_id, from_date, to_date, is_half_day, working_days, status)
values (:'tenant_id', :'campus_id', :'s1', :'unpaid_type', '2026-09-28', '2026-10-03', false, :'days_all', 'approved');

select ok(:'days_sep'::numeric > 0 and :'days_oct'::numeric > 0, 'fixture: the leave has working days in both months');
select is(public.fn_unpaid_days(:'s1'::uuid, '2026-09-01', '2026-09-30'), :'days_sep'::numeric,
  'HR-05: September is charged only the leave days that fall in September');
select is(public.fn_unpaid_days(:'s1'::uuid, '2026-10-01', '2026-10-31'), :'days_oct'::numeric,
  'HR-05: October is charged only the leave days that fall in October');
select is(public.fn_unpaid_days(:'s1'::uuid, '2026-09-01', '2026-09-30') + public.fn_unpaid_days(:'s1'::uuid, '2026-10-01', '2026-10-31'),
  :'days_all'::numeric, 'HR-05: the two months together charge the leave exactly once');
select is(public.fn_unpaid_days(:'s1'::uuid, '2026-11-01', '2026-11-30'), 0::numeric, 'a month the leave does not touch is charged nothing');
-- a half day of unpaid leave is still half a day
insert into public.leave_application (tenant_id, campus_id, staff_id, leave_type_id, from_date, to_date, is_half_day, working_days, status)
values (:'tenant_id', :'campus_id', :'s1', :'unpaid_type', '2026-11-10', '2026-11-10', true, 0.5, 'approved');
select is(public.fn_unpaid_days(:'s1'::uuid, '2026-11-01', '2026-11-30'), 0.5::numeric, 'half a day of unpaid leave is charged as half a day');
select is(
  public.fn_attendance_deduction_paisa(:'s1'::uuid, 7800000, '2026-09-01', '2026-09-30', 26),
  round(7800000 * :'days_sep'::numeric / 26)::bigint,
  'HR-05: the September deduction is for September''s days only');

-- ── FIN-06: an instalment bigger than the pay ─────────────────────────────────────────────────
insert into public.staff_loan (tenant_id, campus_id, staff_id, loan_type, principal_paisa, installment_paisa, disbursed_at, repayment_start_month, status)
values (:'tenant_id', :'campus_id', :'s1', 'loan', 10000000, 1000000, '2026-07-01', '2026-08-01', 'active') returning id as loan1 \gset
insert into public.staff_loan (tenant_id, campus_id, staff_id, loan_type, principal_paisa, installment_paisa, disbursed_at, repayment_start_month, status)
values (:'tenant_id', :'campus_id', :'s2', 'loan', 20000000, 5000000, '2026-07-01', '2026-08-01', 'active') returning id as loan2 \gset

select set_config('request.jwt.claims', :'owner_claims', true);
select public.generate_payroll_run(:'campus_id'::uuid, '2026-08-01'::date) as run_aug \gset
select gross_paisa as g1, attendance_deduction_paisa as a1, tax_withholding_paisa as t1, other_deductions_paisa as o1, loan_recovery_paisa as l1, net_paisa as n1
  from public.payroll_run_line where payroll_run_id = :'run_aug' and staff_id = :'s1' \gset
select gross_paisa as g2, attendance_deduction_paisa as a2, tax_withholding_paisa as t2, other_deductions_paisa as o2, loan_recovery_paisa as l2, net_paisa as n2
  from public.payroll_run_line where payroll_run_id = :'run_aug' and staff_id = :'s2' \gset

select ok(:'g1'::bigint > 7800000, 'a month before payroll was first generated is still paid: the standard components are not dated to the day they were added');
select is(:'l1'::bigint, 1000000::bigint, 'an instalment the pay covers is recovered in full');
select is(:'n1'::bigint, :'g1'::bigint - :'a1'::bigint - :'t1'::bigint - :'o1'::bigint - :'l1'::bigint, 'and net pay is gross less every deduction');
select ok(:'g2'::bigint - :'a2'::bigint - :'t2'::bigint - :'o2'::bigint < 5000000, 'fixture: the second employee''s pay is smaller than her instalment');
select is(:'l2'::bigint, greatest(:'g2'::bigint - :'a2'::bigint - :'t2'::bigint - :'o2'::bigint, 0),
  'FIN-06: the loan takes only what the pay has left after tax and other deductions');
select is(:'n2'::bigint, 0::bigint, 'FIN-06: her net pay is zero, not a floored negative');
select is(:'n2'::bigint, :'g2'::bigint - :'a2'::bigint - :'t2'::bigint - :'o2'::bigint - :'l2'::bigint, 'FIN-06: and the payslip adds up');
select is((select total_repaid_paisa from public.staff_loan where id = :'loan2'), :'l2'::bigint,
  'FIN-06: the loan is reduced by what was actually recovered, not by the whole instalment');
select ok((select notes like '%did not cover%' from public.staff_loan_recovery where loan_id = :'loan2' and payroll_run_id = :'run_aug'),
  'FIN-06: the recovery row says it is only part of the instalment');

-- with a take-home floor of 50 percent, half the gross is kept and the loan gets the rest
update public.payroll_config set net_pay_floor_pct = 50 where campus_id = :'campus_id';
select public.generate_payroll_run(:'campus_id'::uuid, '2026-08-01'::date);
select gross_paisa as g2, attendance_deduction_paisa as a2, tax_withholding_paisa as t2, other_deductions_paisa as o2, loan_recovery_paisa as l2, net_paisa as n2
  from public.payroll_run_line where payroll_run_id = :'run_aug' and staff_id = :'s2' \gset
select is(:'n2'::bigint, round(:'g2'::numeric * 50 / 100)::bigint, 'FIN-06: with a 50 percent floor she takes home half her gross');
select is(:'l2'::bigint, greatest(:'g2'::bigint - :'a2'::bigint - :'t2'::bigint - :'o2'::bigint - round(:'g2'::numeric * 50 / 100)::bigint, 0),
  'FIN-06: and the loan recovers what is left above the floor');
select is((select total_repaid_paisa from public.staff_loan where id = :'loan2'), :'l2'::bigint,
  'FIN-06: regenerating the run replaces the recovery, it does not add a second one');
update public.payroll_config set net_pay_floor_pct = 0 where campus_id = :'campus_id';
select public.generate_payroll_run(:'campus_id'::uuid, '2026-08-01'::date);

-- ── FIN-07: marking the run paid ──────────────────────────────────────────────────────────────
select public.ensure_chart_of_accounts();
select throws_ok(format($$ select public.mark_payroll_run_paid(%L) $$, :'run_aug'), '55000', 'RUN_NOT_LOCKED',
  'FIN-07: a run that is not locked cannot be marked paid');
update public.payroll_run set status = 'pending_approval', approved_at = now(), approved_by = :'owner_uid' where id = :'run_aug';
select public.fn_lock_payroll_run(:'run_aug'::uuid);
select total_net_paisa as net_aug from public.payroll_run where id = :'run_aug' \gset

select set_config('request.jwt.claims', :'teacher_claims', true);
select throws_ok(format($$ select public.mark_payroll_run_paid(%L) $$, :'run_aug'), '42501', 'FORBIDDEN', 'FIN-07: a teacher cannot mark a run paid');
select set_config('request.jwt.claims', :'acct_claims', true);
select throws_ok(format($$ select public.mark_payroll_run_paid(%L, %L) $$, :'run_aug', app.fn_karachi_today() + 1), '22023', 'PAID_DATE_IN_FUTURE',
  'FIN-07: the payment date cannot be in the future');
select lives_ok(format($$ select public.mark_payroll_run_paid(%L, %L, 'HBL batch 0042') $$, :'run_aug', app.fn_karachi_today() - 1),
  'FIN-07: the accountant marks the locked run paid');
select is((select status::text from public.payroll_run where id = :'run_aug'), 'paid', 'FIN-07: the run is paid');
select ok((select paid_on = app.fn_karachi_today() - 1 and paid_by = :'acct_uid' and payment_reference = 'HBL batch 0042' and paid_at is not null
             from public.payroll_run where id = :'run_aug'), 'FIN-07: with the date, who recorded it and the bank reference');
select is(
  (select string_agg(a.code || ':' || l.debit || ':' || l.credit, ',' order by a.code)
     from public.journal_entry j join public.journal_line l on l.entry_id = j.id join public.gl_account a on a.id = l.account_id
    where j.tenant_id = :'tenant_id' and j.source_kind = 'payroll_payment' and j.source_id = :'run_aug'),
  '1010:0:' || :'net_aug' || ',2100:' || :'net_aug' || ':0',
  'FIN-07: the accounts clear salaries payable against the bank for the net pay');
select is((select entry_date from public.journal_entry where tenant_id = :'tenant_id' and source_kind = 'payroll_payment' and source_id = :'run_aug'),
  app.fn_karachi_today() - 1, 'FIN-07: dated the day the salaries were paid');
select throws_ok(format($$ select public.mark_payroll_run_paid(%L) $$, :'run_aug'), '55000', 'RUN_ALREADY_PAID', 'FIN-07: a run is marked paid once');
select throws_ok(format($$ update public.payroll_run set total_net_paisa = 1 where id = %L $$, :'run_aug'), 'P0001', null,
  'a paid run stays frozen');

-- ── HR-04: cancelling approved leave ──────────────────────────────────────────────────────────
insert into public.leave_type (tenant_id, code, name_en, entitlement_days, is_paid)
values (:'tenant_id', 'CAS-T', 'Casual leave', 10, true) returning id as casual \gset
select set_config('request.jwt.claims', :'owner_claims', true);
select public.fn_grant_leave_balance(:'s3'::uuid, :'casual'::uuid, 10);

-- (a) leave that is still ahead: she cancels it herself
select set_config('request.jwt.claims', :'teacher_claims', true);
select public.apply_for_leave(:'s3'::uuid, :'casual'::uuid, app.fn_karachi_today() + 20, app.fn_karachi_today() + 20) as ahead \gset
select set_config('request.jwt.claims', :'owner_claims', true);
select public.fn_decide_leave_application(:'ahead'::uuid, 'approved');
select public.fn_leave_balance(:'s3'::uuid, :'casual'::uuid) as bal_after_ahead \gset
select is((select count(*)::int from public.staff_attendance where staff_id = :'s3' and source = 'leave'), 1, 'approval marks the day on leave');
select set_config('request.jwt.claims', :'teacher_claims', true);
select lives_ok(format($$ select public.cancel_leave_application(%L) $$, :'ahead'), 'HR-04: an employee cancels her own leave before it starts');
select is(public.fn_leave_balance(:'s3'::uuid, :'casual'::uuid), 10::numeric, 'and gets the days back');
select is((select count(*)::int from public.staff_attendance where staff_id = :'s3' and source = 'leave'), 0,
  'HR-04: the day is no longer marked on leave');

-- (b) leave that was taken last week
select public.apply_for_leave(:'s3'::uuid, :'casual'::uuid, app.fn_karachi_today() - 7, app.fn_karachi_today() - 7) as taken \gset
select set_config('request.jwt.claims', :'owner_claims', true);
select public.fn_decide_leave_application(:'taken'::uuid, 'approved');
select public.fn_leave_balance(:'s3'::uuid, :'casual'::uuid) as bal_taken \gset
select set_config('request.jwt.claims', :'teacher_claims', true);
select throws_ok(format($$ select public.cancel_leave_application(%L) $$, :'taken'), '55000', 'LEAVE_ALREADY_STARTED',
  'HR-04: an employee cannot cancel leave she has already taken');
select is(public.fn_leave_balance(:'s3'::uuid, :'casual'::uuid), :'bal_taken'::numeric, 'HR-04: and her balance is not restored');
-- leave that starts today is already started
select public.apply_for_leave(:'s3'::uuid, :'casual'::uuid, app.fn_karachi_today(), app.fn_karachi_today()) as today_leave \gset
select set_config('request.jwt.claims', :'owner_claims', true);
select public.fn_decide_leave_application(:'today_leave'::uuid, 'approved');
select set_config('request.jwt.claims', :'teacher_claims', true);
select throws_ok(format($$ select public.cancel_leave_application(%L) $$, :'today_leave'), '55000', 'LEAVE_ALREADY_STARTED',
  'HR-04: nor leave that starts today');

-- HR or the owner can still cancel it, for instance when she came to work after all
select set_config('request.jwt.claims', :'owner_claims', true);
select lives_ok(format($$ select public.cancel_leave_application(%L) $$, :'taken'), 'HR-04: the owner cancels leave that has started');
select is((select status::text from public.leave_application where id = :'taken'), 'cancelled', 'the application is cancelled');
select is((select count(*)::int from public.staff_attendance where staff_id = :'s3' and att_date = app.fn_karachi_today() - 7), 0,
  'HR-04: and the day is cleared in attendance so it can be marked for what happened');

select * from finish();
rollback;
