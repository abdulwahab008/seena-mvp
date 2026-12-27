-- pgTAP tests for audit step 3.32a (ACADEMY_AUDIT.md: FIN-10, FIN-14, FIN-17, FIN-18).
--
-- A second person on money that leaves the books (bad-debt write-offs, staff loans, concessions),
-- and honest dates on money that comes in (no closed day, no closed year, no day that has not come).
begin;
select plan(93);

-- ── fixtures, as the database owner ──────────────────────────────────────────
select public.provision_tenant('test-audit332-a', 'Audit 332 A', 'owner@audit332-a.test');
select id as tenant_a from public.tenant where slug = 'test-audit332-a' \gset
select id as campus_a from public.campus where tenant_id = :'tenant_a' limit 1 \gset
insert into public.campus (tenant_id, code, name) values (:'tenant_a', 'B332', 'Second Campus') returning id as campus_b \gset
select id as session_a from public.academic_session where tenant_id = :'tenant_a' limit 1 \gset
select id as class_a from public.class_level where tenant_id = :'tenant_a' order by name_en limit 1 \gset

select public.provision_tenant('test-audit332-z', 'Audit 332 Z', 'owner@audit332-z.test');
select id as tenant_z from public.tenant where slug = 'test-audit332-z' \gset
select id as campus_z from public.campus where tenant_id = :'tenant_z' limit 1 \gset
select id as session_z from public.academic_session where tenant_id = :'tenant_z' limit 1 \gset
select id as class_z from public.class_level where tenant_id = :'tenant_z' order by name_en limit 1 \gset

select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as principal_uid \gset
select gen_random_uuid() as principal2_uid \gset
select gen_random_uuid() as principal_b_uid \gset
select gen_random_uuid() as clerk_uid \gset
select gen_random_uuid() as hr_b_uid \gset
select gen_random_uuid() as owner_z_uid \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role) values
  (:'owner_uid', 'head@audit332-a.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'principal_uid', 'principal@audit332-a.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'principal2_uid', 'principal2@audit332-a.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'principal_b_uid', 'principal-b@audit332-a.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'clerk_uid', 'clerk@audit332-a.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'hr_b_uid', 'hr-b@audit332-a.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'owner_z_uid', 'head@audit332-z.test', 'x', now(), 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_a', 'owner', 'Head A'),
  (:'principal_uid', :'tenant_a', 'principal', 'Principal A'),
  (:'principal2_uid', :'tenant_a', 'principal', 'Second Principal A'),
  (:'principal_b_uid', :'tenant_a', 'principal', 'Principal B'),
  (:'clerk_uid', :'tenant_a', 'accountant', 'Clerk A'),
  (:'hr_b_uid', :'tenant_a', 'hr_manager', 'HR B'),
  (:'owner_z_uid', :'tenant_z', 'owner', 'Head Z');

select json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_a', :'campus_b'), 'sub', :'owner_uid')::text as owner_claims \gset
select json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a', 'app_role', 'principal', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'principal_uid')::text as principal_claims \gset
select json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a', 'app_role', 'principal', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'principal2_uid')::text as principal2_claims \gset
select json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a', 'app_role', 'principal', 'campus_ids', json_build_array(:'campus_b'), 'sub', :'principal_b_uid')::text as principal_b_claims \gset
select json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a', 'app_role', 'accountant', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'clerk_uid')::text as clerk_claims \gset
select json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a', 'app_role', 'hr_manager', 'campus_ids', json_build_array(:'campus_b'), 'sub', :'hr_b_uid')::text as hr_b_claims \gset
select json_build_object('role', 'authenticated', 'tenant_id', :'tenant_z', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_z'), 'sub', :'owner_z_uid')::text as owner_z_claims \gset
select json_build_object('role', 'authenticated', 'tenant_id', :'tenant_z', 'app_role', 'accountant', 'campus_ids', json_build_array(:'campus_z'))::text as clerk_z_claims \gset
select app.fn_karachi_today() as today \gset
select date_trunc('month', app.fn_karachi_today())::date as this_month \gset

insert into public.staff (tenant_id, campus_id, employee_code, full_name, gender, id_document_type, cnic, doj, employment_status) values
  (:'tenant_a', :'campus_a', 'EMP-332A', 'Loan Person', 'male', 'cnic', '35201-3320001-1', '2026-01-01', 'active')
returning id as staff_a \gset
insert into public.staff (tenant_id, campus_id, employee_code, full_name, gender, id_document_type, cnic, doj, employment_status) values
  (:'tenant_a', :'campus_a', 'EMP-332B', 'Advance Person', 'female', 'cnic', '35201-3320002-2', '2026-01-01', 'active')
returning id as staff_b \gset
insert into public.employee_salary_structure (tenant_id, campus_id, staff_id, validity, basic_paisa) values
  (:'tenant_a', :'campus_a', :'staff_a', daterange('2026-01-01', '2099-12-31', '[]'), 8000000),
  (:'tenant_a', :'campus_a', :'staff_b', daterange('2026-01-01', '2099-12-31', '[]'), 8000000);

set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.create_section(:'campus_a'::uuid, :'session_a'::uuid, :'class_a'::uuid, 'Audit-332', 40) as section_a \gset
select public.create_student(:'campus_a'::uuid, 'Debt Child', '2012-01-01'::date, 'male') as student_a \gset
select public.enrol_student(:'section_a'::uuid, :'student_a'::uuid) as enrol_a \gset
select public.create_student(:'campus_a'::uuid, 'Paying Child', '2012-02-02'::date, 'female') as student_p \gset
select public.enrol_student(:'section_a'::uuid, :'student_p'::uuid) as enrol_p \gset
select public.post_ledger_entry(:'enrol_a'::uuid, 'charge', 500000::bigint, 'debit');
select public.post_ledger_entry(:'enrol_p'::uuid, 'charge', 900000::bigint, 'debit');
select public.ensure_chart_of_accounts();
select public.seed_default_fee_heads(:'tenant_a'::uuid);
select id as tuition_id from public.fee_head where tenant_id = :'tenant_a' and code = 'TUITION' \gset
select public.create_concession_scheme('HARD332', 'Hardship', 'مالی مشکلات', 'percentage', 10, array[:'tuition_id']::uuid[],
  p_max_value => 25, p_approver_role => 'principal') as scheme_id \gset

select set_config('request.jwt.claims', :'owner_z_claims', true);
select public.create_section(:'campus_z'::uuid, :'session_z'::uuid, :'class_z'::uuid, 'Audit-332Z', 40) as section_z \gset
select public.create_student(:'campus_z'::uuid, 'Other School Child', '2012-03-03'::date, 'male') as student_z \gset
select public.enrol_student(:'section_z'::uuid, :'student_z'::uuid) as enrol_z \gset
select public.post_ledger_entry(:'enrol_z'::uuid, 'charge', 700000::bigint, 'debit');
reset role;

-- ── FIN-10: a bad-debt write-off is asked for, then decided by the owner ─────
select ok(
  not has_function_privilege('anon', 'public.write_off_bad_debt(uuid, bigint, text)', 'execute')
  and not has_function_privilege('anon', 'public.decide_bad_debt_write_off(uuid, boolean, text)', 'execute'),
  'FIN-10: neither asking for a write-off nor deciding one is open to someone who is not signed in'
);
select ok(
  not has_function_privilege('authenticated', 'app.fn_apply_bad_debt(uuid, text)', 'execute'),
  'FIN-10: the step that credits the ledger cannot be called from the API'
);

set local role authenticated;
select set_config('request.jwt.claims', :'principal_b_claims', true);
select throws_ok(format($$ select public.write_off_bad_debt(%L, 100000, 'Family left the city') $$, :'enrol_a'), '42501', 'FORBIDDEN',
  'FIN-10: a principal cannot ask to write off dues of a student in another campus');

select set_config('request.jwt.claims', :'principal_claims', true);
select public.write_off_bad_debt(:'enrol_a'::uuid, 200000::bigint, 'Family left the city') as wo1 \gset
select is((select status::text from public.fee_bad_debt where id = :'wo1'), 'pending', 'FIN-10: a principal''s write-off is a request');
select is((select fee_ledger_id from public.fee_bad_debt where id = :'wo1'), null, 'FIN-10: nothing is posted to the ledger for a request');
select is((select requested_by from public.fee_bad_debt where id = :'wo1'), :'principal_uid'::uuid, 'FIN-10: who asked is recorded');
select is(public.student_balance(:'enrol_a'::uuid), 500000::bigint, 'FIN-10: the family still owes all of it');
select throws_ok(format($$ select public.write_off_bad_debt(%L, 100000, 'Asking a second time') $$, :'enrol_a'), '55000', 'WRITE_OFF_ALREADY_PENDING',
  'FIN-10: one request at a time per student');
select throws_ok(format($$ select public.decide_bad_debt_write_off(%L, true) $$, :'wo1'), '42501', 'FORBIDDEN',
  'FIN-10: the principal cannot approve the request');
select is((select count(*)::int from public.approvals_inbox() where queue = 'fee_write_off'), 0, 'FIN-10: a principal is not given the write-off queue');

select set_config('request.jwt.claims', :'clerk_claims', true);
select throws_ok(format($$ select public.decide_bad_debt_write_off(%L, true) $$, :'wo1'), '42501', 'FORBIDDEN',
  'FIN-10: nor can the accountant');

select set_config('request.jwt.claims', :'owner_claims', true);
select is((select waiting from public.approvals_inbox() where queue = 'fee_write_off'), 1, 'FIN-10: the request is in the owner''s approvals inbox');
select is((public.dashboard_summary() ->> 'bad_debt_total_paisa')::bigint, 0::bigint, 'FIN-10: the dashboard does not count a request as written off');
select throws_ok(format($$ select public.decide_bad_debt_write_off(%L, false) $$, :'wo1'), '22023', 'DECISION_NOTE_REQUIRED',
  'FIN-10: saying no needs a reason');
select is(public.decide_bad_debt_write_off(:'wo1'::uuid, false, 'Ask the family once more'), 'rejected', 'FIN-10: the owner can reject it');
select is(public.student_balance(:'enrol_a'::uuid), 500000::bigint, 'FIN-10: a rejected request changes nothing');
select throws_ok(format($$ select public.decide_bad_debt_write_off(%L, true) $$, :'wo1'), '55000', 'WRITE_OFF_NOT_PENDING',
  'FIN-10: a decided request cannot be decided again');
select throws_ok(format($$ select public.decide_bad_debt_write_off(%L, true) $$, gen_random_uuid()), 'P0002', 'WRITE_OFF_NOT_FOUND',
  'FIN-10: an unknown request is refused');

-- The family pays part of it while a second request waits: the request is then for more than is owed.
select set_config('request.jwt.claims', :'principal_claims', true);
select public.write_off_bad_debt(:'enrol_a'::uuid, 400000::bigint, 'Family left the city') as wo2 \gset
select set_config('request.jwt.claims', :'clerk_claims', true);
select public.record_payment(:'enrol_a'::uuid, 200000::bigint, 'cash') as pay_a \gset
select set_config('request.jwt.claims', :'owner_claims', true);
select throws_ok(format($$ select public.decide_bad_debt_write_off(%L, true) $$, :'wo2'), '23514', 'MORE_THAN_OWED',
  'FIN-10: approval is refused when the family has paid since and less is owed than was asked');
select public.decide_bad_debt_write_off(:'wo2'::uuid, false, 'Part was paid, ask again for the rest');

select set_config('request.jwt.claims', :'principal_claims', true);
select public.write_off_bad_debt(:'enrol_a'::uuid, 300000::bigint, 'Family left the city, rest unrecoverable') as wo3 \gset
select set_config('request.jwt.claims', :'owner_claims', true);
select is(public.decide_bad_debt_write_off(:'wo3'::uuid, true, 'Agreed'), 'approved', 'FIN-10: the owner approves');
select is(public.student_balance(:'enrol_a'::uuid), 0::bigint, 'FIN-10: only now does the balance fall');
select is(
  (select l.entry_type::text || '/' || l.source_type from public.fee_ledger l join public.fee_bad_debt b on b.fee_ledger_id = l.id where b.id = :'wo3'),
  'write_off/bad_debt', 'FIN-10: through one write-off entry in the fee ledger');
select is((select decided_by from public.fee_bad_debt where id = :'wo3'), :'owner_uid'::uuid, 'FIN-10: who approved is recorded');
select is((public.dashboard_summary() ->> 'bad_debt_total_paisa')::bigint, 300000::bigint, 'FIN-10: and the dashboard counts it');

select public.write_off_bad_debt(:'enrol_p'::uuid, 100000::bigint, 'Agreed with the family') as wo_owner \gset
select is((select status::text from public.fee_bad_debt where id = :'wo_owner'), 'approved', 'FIN-10: the owner''s own write-off is applied at once');
select is(public.student_balance(:'enrol_p'::uuid), 800000::bigint, 'FIN-10: and credits the ledger');

reset role;
insert into public.fee_bad_debt (tenant_id, campus_id, enrolment_id, amount_paisa, reason, status, requested_by)
values (:'tenant_a', :'campus_a', :'enrol_p', 1000, 'Asked while still a principal', 'pending', :'owner_uid')
returning id as wo_self \gset
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select throws_ok(format($$ select public.decide_bad_debt_write_off(%L, true) $$, :'wo_self'), '42501', 'WRITE_OFF_SELF_APPROVAL',
  'FIN-10: nobody approves a request they made themselves');
select set_config('request.jwt.claims', :'owner_z_claims', true);
select throws_ok(format($$ select public.decide_bad_debt_write_off(%L, true) $$, :'wo_self'), 'P0002', 'WRITE_OFF_NOT_FOUND',
  'FIN-10: the owner of another school cannot decide it');
reset role;
delete from public.fee_bad_debt where id = :'wo_self';

-- ── FIN-14: a staff loan waits for the owner; a repayment cannot overshoot ───
select ok(
  not has_table_privilege('authenticated', 'public.staff_loan', 'insert')
  and not has_table_privilege('authenticated', 'public.staff_loan_recovery', 'insert'),
  'FIN-14: no signed-in user can insert a loan or a repayment directly'
);
select ok(
  not has_function_privilege('anon', 'public.request_staff_loan(uuid, text, bigint, bigint, date, date, text)', 'execute')
  and not has_function_privilege('anon', 'public.decide_staff_loan(uuid, boolean, text)', 'execute')
  and not has_function_privilege('anon', 'public.record_loan_payoff(uuid, bigint, text)', 'execute'),
  'FIN-14: the loan functions are not open to someone who is not signed in'
);

set local role authenticated;
select set_config('request.jwt.claims', :'clerk_claims', true);
select throws_ok(format($$ insert into public.staff_loan (tenant_id, campus_id, staff_id, loan_type, principal_paisa, installment_paisa, disbursed_at, repayment_start_month, status)
  values (%L, %L, %L, 'loan', 500000, 100000, %L, %L, 'active') $$, :'tenant_a', :'campus_a', :'staff_a', :'today', :'this_month'), '42501', null,
  'FIN-14: the accountant cannot write a loan into the table as already approved');
select public.request_staff_loan(:'staff_a'::uuid, 'loan', 1000000, 250000) as loan1 \gset
select is((select status from public.staff_loan where id = :'loan1'), 'pending', 'FIN-14: a loan the accountant enters waits for the owner');
select is((select approved_by from public.staff_loan where id = :'loan1'), null, 'FIN-14: and names nobody as its approver');
select throws_ok(format($$ select public.decide_staff_loan(%L, true) $$, :'loan1'), '42501', 'FORBIDDEN', 'FIN-14: the accountant cannot approve it');
select throws_ok(format($$ select public.record_loan_payoff(%L, 1000) $$, :'loan1'), '55000', 'LOAN_NOT_OPEN', 'FIN-14: nothing can be repaid on a loan that was never paid out');
select throws_ok(format($$ select public.request_staff_loan(%L, 'security_deposit', 100000, 10000) $$, :'staff_a'), '22023', 'LOAN_TYPE_INVALID', 'FIN-14: a security deposit is not entered as a loan');
select throws_ok(format($$ select public.request_staff_loan(%L, 'loan', 100000, 200000) $$, :'staff_a'), '23514', 'INSTALLMENT_TOO_LARGE', 'FIN-14: an instalment larger than the loan is refused');
select throws_ok(format($$ select public.request_staff_loan(%L, 'loan', 0, 0) $$, :'staff_a'), '23514', 'AMOUNT_MUST_BE_POSITIVE', 'FIN-14: so is a loan of nothing');
select throws_ok(format($$ select public.request_staff_loan(%L, 'loan', 100000, 10000, %L::date) $$, :'staff_a', :'today'::date + 90), '22008', 'DISBURSAL_DATE_INVALID', 'FIN-14: and one paid out months from now');
select throws_ok(format($$ select public.request_staff_loan(%L, 'loan', 100000, 10000, %L::date, %L::date) $$, :'staff_a', :'today', :'this_month'::date - 40), '22008', 'REPAYMENT_BEFORE_DISBURSAL', 'FIN-14: repayment cannot start before the money is paid out');
select throws_ok(format($$ select public.request_staff_loan(%L, 'loan', 100000, 10000) $$, gen_random_uuid()), 'P0002', 'STAFF_NOT_FOUND', 'FIN-14: an unknown member of staff is refused');
select is((select count(*)::int from public.approvals_inbox() where queue = 'staff_loan'), 0, 'FIN-14: the accountant is not given the loans queue');

select set_config('request.jwt.claims', :'hr_b_claims', true);
select throws_ok(format($$ select public.request_staff_loan(%L, 'loan', 100000, 10000) $$, :'staff_a'), '42501', 'FORBIDDEN', 'FIN-14: an HR manager cannot enter a loan for staff of another campus');

select set_config('request.jwt.claims', :'owner_claims', true);
select is((select waiting from public.approvals_inbox() where queue = 'staff_loan'), 1, 'FIN-14: the loan is in the owner''s approvals inbox');
select is((select count(*)::int from public.journal_entry where source_kind = 'staff_loan' and source_id = :'loan1'), 0, 'FIN-14: a loan that waits is not in the accounts');
select public.request_staff_loan(:'staff_b'::uuid, 'salary_advance', 400000, 100000) as loan2 \gset
select is((select status from public.staff_loan where id = :'loan2'), 'active', 'FIN-14: a loan the owner enters is approved at once');
select is((select count(*)::int from public.journal_entry where source_kind = 'staff_loan' and source_id = :'loan2'), 1, 'FIN-14: and is posted to the accounts');

-- Payroll recovers from the approved loan only.
select public.generate_payroll_run(:'campus_a'::uuid, :'this_month'::date) as run_a \gset
select is((select count(*)::int from public.staff_loan_recovery where loan_id = :'loan1'), 0, 'FIN-14: payroll recovers nothing for a loan that waits');
select is((select coalesce(sum(amount_paisa), 0)::bigint from public.staff_loan_recovery where loan_id = :'loan2'), 100000::bigint, 'FIN-14: while the approved advance is recovered as usual');

select throws_ok(format($$ select public.decide_staff_loan(%L, false) $$, :'loan1'), '22023', 'DECISION_NOTE_REQUIRED', 'FIN-14: saying no needs a reason');
select is(public.decide_staff_loan(:'loan1'::uuid, true, 'Agreed with the member of staff'), 'approved', 'FIN-14: the owner approves');
select is((select status || '/' || (approved_by = :'owner_uid')::text from public.staff_loan where id = :'loan1'), 'active/true', 'FIN-14: the loan is active and the owner is its approver');
select ok((select disbursed_at >= :'today'::date from public.staff_loan where id = :'loan1'), 'FIN-14: the money is not dated before the approval');
select is((select count(*)::int from public.journal_entry where source_kind = 'staff_loan' and source_id = :'loan1'), 1, 'FIN-14: approval is what posts it to the accounts');
select throws_ok(format($$ select public.decide_staff_loan(%L, true) $$, :'loan1'), '55000', 'LOAN_NOT_PENDING', 'FIN-14: a decided loan cannot be decided again');
select throws_ok(format($$ select public.decide_staff_loan(%L, true) $$, gen_random_uuid()), 'P0002', 'LOAN_NOT_FOUND', 'FIN-14: an unknown loan is refused');

select set_config('request.jwt.claims', :'clerk_claims', true);
select public.request_staff_loan(:'staff_a'::uuid, 'salary_advance', 300000, 100000) as loan3 \gset
select set_config('request.jwt.claims', :'owner_claims', true);
select is(public.decide_staff_loan(:'loan3'::uuid, false, 'One loan at a time'), 'rejected', 'FIN-14: the owner can reject');
select is((select count(*)::int from public.journal_entry where source_kind = 'staff_loan' and source_id = :'loan3'), 0, 'FIN-14: a rejected loan never reaches the accounts');

reset role;
insert into public.staff_loan (tenant_id, campus_id, staff_id, loan_type, principal_paisa, installment_paisa, disbursed_at, repayment_start_month, status, created_by)
values (:'tenant_a', :'campus_a', :'staff_b', 'loan', 200000, 50000, :'today', :'this_month', 'pending', :'owner_uid')
returning id as loan_self \gset
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select throws_ok(format($$ select public.decide_staff_loan(%L, true) $$, :'loan_self'), '42501', 'LOAN_SELF_APPROVAL', 'FIN-14: nobody approves a loan they entered themselves while it waits');

-- Lump-sum repayments: loan1 is 10,000 rupees, nothing repaid yet.
select set_config('request.jwt.claims', :'clerk_claims', true);
select throws_ok(format($$ insert into public.staff_loan_recovery (loan_id, amount_paisa, notes) values (%L, 100000, 'by hand') $$, :'loan1'), '42501', null,
  'FIN-14: a repayment cannot be written into the table directly');
select throws_ok(format($$ select public.record_loan_payoff(%L, 1500000) $$, :'loan1'), '23514', 'LOAN_OVERPAID', 'FIN-14: a repayment larger than what is owed is refused');
select throws_ok(format($$ select public.record_loan_payoff(%L, 0) $$, :'loan1'), '23514', 'AMOUNT_MUST_BE_POSITIVE', 'FIN-14: so is a repayment of nothing');
select lives_ok(format($$ select public.record_loan_payoff(%L, 400000, 'Paid in cash') $$, :'loan1'), 'FIN-14: a part repayment is taken');
select is((select total_repaid_paisa from public.staff_loan where id = :'loan1'), 400000::bigint, 'FIN-14: and counted on the loan');
select throws_ok(format($$ select public.record_loan_payoff(%L, 600001) $$, :'loan1'), '23514', 'LOAN_OVERPAID', 'FIN-14: the next one cannot take more than the rest');
select lives_ok(format($$ select public.record_loan_payoff(%L, 600000) $$, :'loan1'), 'FIN-14: the rest can be repaid');
select is((select status from public.staff_loan where id = :'loan1'), 'closed', 'FIN-14: which closes the loan');
select throws_ok(format($$ select public.record_loan_payoff(%L, 1) $$, :'loan1'), '55000', 'LOAN_NOT_OPEN', 'FIN-14: a closed loan takes no more repayments');
select set_config('request.jwt.claims', :'hr_b_claims', true);
select throws_ok(format($$ select public.record_loan_payoff(%L, 1000) $$, :'loan2'), '42501', 'FORBIDDEN', 'FIN-14: HR of another campus cannot record a repayment');
reset role;
select throws_ok(format($$ insert into public.staff_loan_recovery (loan_id, amount_paisa, notes) values (%L, 400000, 'too much') $$, :'loan2'), '23514', 'LOAN_OVERPAID',
  'FIN-14: the table itself refuses repayments that add up to more than was lent');

-- ── FIN-18: a concession is not approved by the person who asked for it ──────
set local role authenticated;
select set_config('request.jwt.claims', :'principal_claims', true);
select public.request_concession_award(:'enrol_p'::uuid, :'scheme_id'::uuid, 10, :'today'::date, :'today'::date + 60) as award1 \gset
select throws_ok(format($$ select public.decide_concession_award(%L, true) $$, :'award1'), '42501', 'CONCESSION_SELF_APPROVAL',
  'FIN-18: the principal who asked for a concession cannot approve it');
select is((select waiting from public.approvals_inbox() where queue = 'concession_award'), 0, 'FIN-18: and their inbox does not count it as theirs to decide');
select set_config('request.jwt.claims', :'principal2_claims', true);
select is((select waiting from public.approvals_inbox() where queue = 'concession_award'), 1, 'FIN-18: another principal of the campus sees it waiting');
select lives_ok(format($$ select public.decide_concession_award(%L, true) $$, :'award1'), 'FIN-18: and can approve it');

-- Changing the value sends it back for approval, and the person who changed it is now the one asking.
select set_config('request.jwt.claims', :'clerk_claims', true);
select public.edit_concession_award(:'award1'::uuid, 15);
select is((select status::text || '/' || (requested_by = :'clerk_uid')::text from public.concession_award where id = :'award1'), 'pending/true',
  'FIN-18: a changed value waits again, in the name of the person who changed it');
select set_config('request.jwt.claims', :'principal_claims', true);
select lives_ok(format($$ select public.decide_concession_award(%L, true) $$, :'award1'), 'FIN-18: the first principal, no longer the one asking, can approve the change');

select public.request_concession_award(:'enrol_a'::uuid, :'scheme_id'::uuid, 10, :'today'::date, :'today'::date + 60) as award2 \gset
select lives_ok(format($$ select public.decide_concession_award(%L, false, 'Entered for the wrong child') $$, :'award2'), 'FIN-18: withdrawing your own request by rejecting it stays possible');

select set_config('request.jwt.claims', :'owner_claims', true);
select public.request_concession_award(:'enrol_a'::uuid, :'scheme_id'::uuid, 5, :'today'::date, :'today'::date + 30) as award3 \gset
select lives_ok(format($$ select public.decide_concession_award(%L, true) $$, :'award3'), 'FIN-18: the owner, with nobody above them, can still approve their own');

-- ── FIN-17: the date money is booked on ──────────────────────────────────────
select set_config('request.jwt.claims', :'clerk_claims', true);
select public.record_payment(:'enrol_p'::uuid, 100000::bigint, 'cash') as pay1 \gset
select is((select value_date from public.fee_payment where id = :'pay1'), :'today'::date, 'FIN-17: a payment with no date is booked today');
select throws_ok(format($$ select public.record_payment(%L, 1000, 'cash', null, %L::date) $$, :'enrol_p', :'today'::date + 1), '22008', 'VALUE_DATE_IN_FUTURE',
  'FIN-17: a payment cannot be dated tomorrow');
select public.record_payment(:'enrol_p'::uuid, 2000::bigint, 'bank_challan', 'SLIP-3', :'today'::date - 3) as pay_back \gset
select is((select value_date from public.fee_payment where id = :'pay_back'), :'today'::date - 3, 'FIN-17: a bank slip from three days ago keeps its date while that day is open');
select throws_ok(format($$ select public.post_ledger_entry(%L, 'charge', 1000, 'debit', null, %L::date) $$, :'enrol_p', :'today'::date + 1), '22008', 'VALUE_DATE_IN_FUTURE',
  'FIN-17: a charge added by hand cannot be dated tomorrow either');

-- The accountant closes today's cash book.
select public.finalise_cash_book_day(:'campus_a'::uuid, :'today'::date);
select public.record_payment(:'enrol_p'::uuid, 5000::bigint, 'cash') as pay_late \gset
select is((select value_date from public.fee_payment where id = :'pay_late'), :'today'::date + 1, 'FIN-17: a payment taken after the day was closed is booked on the next open day');
select is((select value_date from public.fee_ledger where source_type = 'fee_payment' and source_id = :'pay_late'), :'today'::date + 1, 'FIN-17: and so is its ledger entry');
select throws_ok(format($$ select public.record_payment(%L, 1000, 'bank_challan', 'SLIP-4', %L::date) $$, :'enrol_p', :'today'::date - 3), '55000', 'DAY_CLOSED',
  'FIN-17: a payment cannot be dated into a day whose cash book is closed');
select throws_ok(format($$ select public.post_ledger_entry(%L, 'charge', 1000, 'debit', null, %L::date) $$, :'enrol_p', :'today'::date - 1), '55000', 'DAY_CLOSED',
  'FIN-17: nor a hand-written charge');
select is((select receipts_paisa from public.cash_book_day where campus_id = :'campus_a' and book_date = :'today'::date), 300000::bigint,
  'FIN-17: the closed day holds what was received in it and nothing that came later');

-- A bank statement line carries the bank's own date; it is moved forward instead of refused.
reset role;
select app.fn_post_system_payment(:'tenant_a'::uuid, :'enrol_p'::uuid, 7000::bigint, 'bank_challan', 'BANK-LINE-1', :'today'::date - 2) as pay_bank \gset
select is((select value_date from public.fee_payment where id = :'pay_bank'), :'today'::date + 1, 'FIN-17: a bank line dated in a closed day is booked on the first open day');

-- Reversing a payment after the close books the reversal on the open day, so a day shows it.
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.reverse_payment(:'pay1'::uuid, 'Entered against the wrong child');
select is(
  (select r.value_date from public.fee_ledger r join public.fee_ledger o on o.id = r.reversal_of_id
    where r.entry_type = 'reversal' and o.source_type = 'fee_payment' and o.source_id = :'pay1'),
  :'today'::date + 1, 'FIN-17: a reversal made after the close is dated on the next open day, not in the closed one');

-- A closed year. The other school has closed no cash-book day, so only the year lock applies.
reset role;
insert into public.gl_setting (tenant_id, locked_through) values (:'tenant_z', :'today'::date - 10)
on conflict (tenant_id) do update set locked_through = excluded.locked_through;
set local role authenticated;
select set_config('request.jwt.claims', :'clerk_z_claims', true);
select throws_ok(format($$ select public.record_payment(%L, 1000, 'bank_challan', 'OLD-1', %L::date) $$, :'enrol_z', :'today'::date - 20), '55000', 'PERIOD_LOCKED',
  'FIN-17: a payment cannot be dated into a closed year');
select lives_ok(format($$ select public.record_payment(%L, 1000, 'bank_challan', 'OLD-2', %L::date) $$, :'enrol_z', :'today'::date - 5),
  'FIN-17: while a date after the close is accepted');
reset role;
select app.fn_post_system_payment(:'tenant_z'::uuid, :'enrol_z'::uuid, 3000::bigint, 'bank_challan', 'BANK-LINE-2', :'today'::date - 20) as pay_bank_z \gset
select is((select value_date from public.fee_payment where id = :'pay_bank_z'), :'today'::date - 9, 'FIN-17: a bank line dated in a closed year is booked on the first day after the close');
select ok(
  not has_function_privilege('authenticated', 'app.fn_money_date(uuid, uuid, date, boolean)', 'execute')
  and not has_function_privilege('anon', 'app.fn_money_date(uuid, uuid, date, boolean)', 'execute'),
  'FIN-17: the date rule itself is not callable from the API'
);

select * from finish();
rollback;
