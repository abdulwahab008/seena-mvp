-- pgTAP tests for audit step 1.13: fee correctness.
--   FIN-13  challans for one class or section
--   FIN-05  challan numbers unique inside a school
--   FIN-04  the amount due comes from what is owed now, not from the arrears printed on the challan
--   FIN-08  late fees are charged, can be paid, and do not compound
--   FIN-09  reversing a payment undoes all of it
begin;
select plan(78);

select public.provision_tenant('test-fee-rules', 'Fee Rules Co', 'owner@feerules.test');
select id as tenant_id from public.tenant where slug = 'test-fee-rules' \gset
select id as campus1_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as class1_id from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
select id as class2_id from public.class_level where tenant_id = :'tenant_id' and code = '2' \gset
insert into public.campus (tenant_id, name, code) values (:'tenant_id', 'North Campus', 'NC') returning id as campus2_id \gset
select gen_random_uuid() as owner_uid \gset
insert into auth.users (id, email, aud, role, encrypted_password) values (:'owner_uid', 'o@feerules.test', 'authenticated', 'authenticated', 'x');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values (:'owner_uid', :'tenant_id', 'owner', 'Fee Rules Owner');

select
  (date_trunc('month', current_date))::date as p1,
  (date_trunc('month', current_date) + interval '1 month')::date as p2,
  (date_trunc('month', current_date) + interval '2 months')::date as p3 \gset

select json_build_object('sub', :'owner_uid', 'tenant_id', :'tenant_id', 'app_role', 'owner',
  'campus_ids', json_build_array(:'campus1_id', :'campus2_id'))::text as owner_claims \gset

set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.set_class_level_active(id, false) from public.class_level where tenant_id = :'tenant_id' and code not in ('1', '2');
select public.seed_default_fee_heads(:'tenant_id'::uuid);
select id as tuition_id from public.fee_head where tenant_id = :'tenant_id' and code = 'TUITION' \gset

select public.create_section(:'campus1_id'::uuid, :'session_id'::uuid, :'class1_id'::uuid, 'A', 20) as sec1 \gset
select public.create_section(:'campus1_id'::uuid, :'session_id'::uuid, :'class2_id'::uuid, 'A', 20) as sec2 \gset
select public.create_section(:'campus2_id'::uuid, :'session_id'::uuid, :'class1_id'::uuid, 'A', 20) as sec3 \gset
select public.create_draft_structure(:'campus1_id'::uuid, :'session_id'::uuid) as st1 \gset
select public.add_structure_line(:'st1'::uuid, :'class1_id'::uuid, :'tuition_id'::uuid, 500000::bigint, 'monthly'::public.fee_frequency);
select public.add_structure_line(:'st1'::uuid, :'class2_id'::uuid, :'tuition_id'::uuid, 500000::bigint, 'monthly'::public.fee_frequency);
select public.publish_fee_structure(:'st1'::uuid);
select public.create_draft_structure(:'campus2_id'::uuid, :'session_id'::uuid) as st2 \gset
select public.add_structure_line(:'st2'::uuid, :'class1_id'::uuid, :'tuition_id'::uuid, 500000::bigint, 'monthly'::public.fee_frequency);
select public.add_structure_line(:'st2'::uuid, :'class2_id'::uuid, :'tuition_id'::uuid, 500000::bigint, 'monthly'::public.fee_frequency);
select public.publish_fee_structure(:'st2'::uuid);

select public.create_student(:'campus1_id'::uuid, 'Kid A', '2015-01-01'::date, 'male') as sa \gset
select public.enrol_student(:'sec1'::uuid, :'sa'::uuid) as ea \gset
select public.create_student(:'campus1_id'::uuid, 'Kid B', '2015-01-02'::date, 'female') as sb \gset
select public.enrol_student(:'sec1'::uuid, :'sb'::uuid) as eb \gset
select public.create_student(:'campus1_id'::uuid, 'Kid C', '2014-01-03'::date, 'male') as sc \gset
select public.enrol_student(:'sec2'::uuid, :'sc'::uuid) as ec \gset
select public.create_student(:'campus2_id'::uuid, 'Kid D', '2015-01-04'::date, 'female') as sd \gset
select public.enrol_student(:'sec3'::uuid, :'sd'::uuid) as ed \gset

-- ── FIN-13: one class, one section, then the rest ─────────────────────────────────────────────
select is(
  (public.generate_challans(:'campus1_id'::uuid, :'session_id'::uuid, :'p1'::date, false, :'class2_id'::uuid) ->> 'generated')::int,
  1, 'FIN-13: generating for one class makes challans for that class only');
select is(
  (select count(*)::int from public.fee_challan where campus_id = :'campus1_id' and billing_period = :'p1'::date),
  1, 'FIN-13: the other class has no challan yet');
select is(
  (select class_level_id from public.fee_challan_batch where campus_id = :'campus1_id' order by started_at desc limit 1),
  :'class2_id'::uuid, 'FIN-13: the batch records the class it was run for');
select is(
  (public.generate_challans(:'campus1_id'::uuid, :'session_id'::uuid, :'p1'::date, false, null, :'sec1'::uuid) ->> 'generated')::int,
  2, 'FIN-13: generating for one section makes challans for that section only');
select is(
  (public.generate_challans(:'campus1_id'::uuid, :'session_id'::uuid, :'p1'::date, false) -> 'generated', public.generate_challans(:'campus1_id'::uuid, :'session_id'::uuid, :'p1'::date, false) -> 'skipped')::text,
  '(0,3)', 'FIN-13: running the whole campus afterwards adds nothing and skips the three that exist');

-- ── FIN-05: numbers are unique in the school ──────────────────────────────────────────────────
select public.generate_challans(:'campus2_id'::uuid, :'session_id'::uuid, :'p1'::date, false);
select challan_no as no_a1, id as a1 from public.fee_challan where enrolment_id = :'ea' and billing_period = :'p1'::date \gset
select challan_no as no_d1, id as d1 from public.fee_challan where enrolment_id = :'ed' and billing_period = :'p1'::date \gset
select is(
  (select count(distinct challan_no)::int from public.fee_challan where tenant_id = :'tenant_id'),
  (select count(*)::int from public.fee_challan where tenant_id = :'tenant_id'),
  'FIN-05: two campuses of one school never issue the same challan number');
select is(left(:'no_a1', 4), '0000', 'FIN-05: a school''s first counter keeps the numbers it always had');
select is(left(:'no_d1', 4), '0001', 'FIN-05: the second campus issues from its own series');
select is(length(:'no_d1'), 12, 'FIN-05: a challan number is still twelve digits');
select is(public.challan_check_digit(left(:'no_d1', 11))::text, right(:'no_d1', 1), 'FIN-05: and still ends in a valid check digit');
select throws_ok($$ select count(*) from public.challan_series $$, '42501', null,
  'FIN-05: staff cannot read or change the series table');

reset role;
select throws_ok(
  format($$ update public.fee_challan set challan_no = %L where id = %L $$, :'no_a1', :'d1'),
  '23505', null, 'FIN-05: the database refuses a second challan with the same number in one school');
select is((select count(*)::int from public.challan_series where tenant_id = :'tenant_id'), 2, 'FIN-05: one series per campus and session');

-- ── FIN-04: what is owed now ──────────────────────────────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.generate_challans(:'campus1_id'::uuid, :'session_id'::uuid, :'p2'::date, false);
select public.generate_challans(:'campus1_id'::uuid, :'session_id'::uuid, :'p3'::date, false);
select challan_no as no_a2, id as a2 from public.fee_challan where enrolment_id = :'ea' and billing_period = :'p2'::date \gset
select challan_no as no_a3, id as a3 from public.fee_challan where enrolment_id = :'ea' and billing_period = :'p3'::date \gset

select is((select net_paisa from public.fee_challan where id = :'a3'), 1500000::bigint,
  'the third month is printed with two months of arrears: 5,000 + 10,000');
select is((public.lookup_challan_for_counter(:'no_a3') ->> 'outstanding_paisa')::bigint, 1500000::bigint,
  'FIN-04: with nothing paid, the counter asks 15,000 for the third month');
select is((public.lookup_challan_for_counter(:'no_a3') ->> 'own_due_paisa')::bigint, 500000::bigint,
  'FIN-04: of which 5,000 is this challan');
select is((public.lookup_challan_for_counter(:'no_a3') ->> 'arrears_due_paisa')::bigint, 1000000::bigint,
  'FIN-04: and 10,000 is earlier dues');
select is((public.lookup_challan_for_counter(:'no_a1') ->> 'outstanding_paisa')::bigint, 500000::bigint,
  'FIN-04: the first month asks for itself only, not for the months after it');
select is((public.lookup_challan_for_counter(:'no_a2') ->> 'outstanding_paisa')::bigint, 1000000::bigint,
  'FIN-04: the second month asks for itself and the first');

select is(
  (select sum(outstanding_paisa)::bigint from public.fee_outstanding_ageing(current_date + 400)),
  (select sum(case when direction = 'debit' then amount_paisa else -amount_paisa end)::bigint from public.fee_ledger where tenant_id = :'tenant_id'),
  'FIN-04: the ageing report adds up to what the ledger says is owed (each challan counted once)');
select is(
  (select billed_paisa from public.fee_collection_by_month(:'p2'::date, :'p2'::date)),
  1500000::bigint, 'FIN-04: billed for a month is that month''s own charges (3 x 5,000), not the arrears printed with them');

select public.record_payment(:'ea'::uuid, 500000::bigint, 'bank_challan'::public.fee_payment_mode, 'BK-A1') as pay_a1 \gset
select is((select status::text from public.fee_challan where id = :'a1'), 'paid', 'the first month is paid');
select is((select net_paisa from public.fee_challan where id = :'a3'), 1500000::bigint, 'what was printed on the third month does not change');
select is((public.lookup_challan_for_counter(:'no_a3') ->> 'outstanding_paisa')::bigint, 1000000::bigint,
  'FIN-04: after the first month is paid, the third month asks 10,000, not the printed 15,000');

select public.upsert_payment_gateway_config('jazzcash', 'MC-JAZZ-1', 'PAY_SECRET_JAZZCASH');
select is((public.create_payment_intent(:'a3'::uuid, 'jazzcash') ->> 'amount_paisa')::bigint, 1000000::bigint,
  'FIN-04: the online payment asks for the same 10,000');

select public.record_payment(:'ea'::uuid, 1000000::bigint, 'bank_challan'::public.fee_payment_mode, 'BK-A23');
select is((select string_agg(status::text, ',' order by billing_period) from public.fee_challan where enrolment_id = :'ea'), 'paid,paid,paid',
  'paying what was asked settles all three months');
select is((select count(*)::int from public.v_drilldown_outstanding where challan_id in (:'a1', :'a2', :'a3')), 0,
  'FIN-04: a paid challan that was printed with arrears is not listed as outstanding');
select is((public.lookup_challan_for_counter(:'no_a3') ->> 'outstanding_paisa')::bigint, 0::bigint,
  'FIN-04: and the counter shows nothing due on it');

-- ── FIN-08: late fees ─────────────────────────────────────────────────────────────────────────
select challan_no as no_b1, id as b1 from public.fee_challan where enrolment_id = :'eb' and billing_period = :'p1'::date \gset
select challan_no as no_b2, id as b2 from public.fee_challan where enrolment_id = :'eb' and billing_period = :'p2'::date \gset
select challan_no as no_b3, id as b3 from public.fee_challan where enrolment_id = :'eb' and billing_period = :'p3'::date \gset
reset role;
-- a flat 100 PKR late fee at campus 1; Kid B's first month is 6 days overdue
insert into public.late_fee_rule (tenant_id, campus_id, session_id, grace_days, basis, amount_paisa, effective_from)
values (:'tenant_id', :'campus1_id', :'session_id', 0, 'flat', 10000, '2000-01-01') returning id as rule1 \gset
update public.fee_challan set due_date = current_date - 6 where id = :'b1';
select ok(exists (select 1 from app.scheduled_job where jobname = 'fees_apply_late_fee' and not enabled and effect = 'charge'),
  'FIN-08: the nightly late-fee job is on the schedule, switched off until the school switches it on');
select ok(not has_function_privilege('authenticated', 'app.fn_challan_due_now_raw(uuid, date)', 'execute')
          and not has_function_privilege('authenticated', 'app.fn_post_late_fee(uuid, date, uuid)', 'execute')
          and not has_function_privilege('anon', 'app.fn_portal_challan_dues(uuid)', 'execute'),
  'the unchecked helpers cannot be called from a browser session');

set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select is((public.lookup_challan_for_counter(:'no_b1') ->> 'outstanding_paisa')::bigint, 510000::bigint,
  'FIN-08: the counter asks for the late fee the parent is shown (5,000 + 100)');
select is((public.lookup_challan_for_counter(:'no_b1') ->> 'late_fee_paisa')::bigint, 10000::bigint, 'FIN-08: and says how much of it is late fee');
select is((public.lookup_challan_for_counter(:'no_b3') ->> 'outstanding_paisa')::bigint, 1510000::bigint,
  'FIN-08: a later challan asks for the earlier months and their late fee');

select public.record_payment(:'eb'::uuid, 500000::bigint, 'bank_challan'::public.fee_payment_mode, 'BK-B1');
select is((select count(*)::int from public.fee_ledger where challan_id = :'b1' and entry_type = 'late_fee' and amount_paisa = 10000), 1,
  'FIN-08: taking a payment posts the late fee to the ledger');
select is((select net_paisa from public.fee_challan_line where challan_id = :'b1' and line_type = 'late_fee'), 10000::bigint,
  'FIN-08: and puts it on the challan as a line that can be paid');
select is((select status::text from public.fee_challan where id = :'b1'), 'part_paid',
  'FIN-08: paying only the fee leaves the challan part paid, not paid');
select is((public.lookup_challan_for_counter(:'no_b1') ->> 'outstanding_paisa')::bigint, 10000::bigint, 'FIN-08: the late fee is what is left');

select public.record_payment(:'eb'::uuid, 10000::bigint, 'bank_challan'::public.fee_payment_mode, 'BK-B1-LATE');
select is((select status::text from public.fee_challan where id = :'b1'), 'paid', 'FIN-08: paying the late fee settles the challan');
select is(
  (select sum(a.amount_paisa)::bigint from public.fee_payment_allocation a join public.fee_head h on h.id = a.fee_head_id
    where a.challan_id = :'b1' and h.code = 'LATE_FEE'),
  10000::bigint, 'FIN-08: the money is recorded against the Late Fee head');
select is(public.student_balance(:'eb'::uuid), 1000000::bigint, 'FIN-08: the ledger agrees: two unpaid months remain');

-- the cut-over date: challans due before it are not charged
reset role;
update public.fee_challan set due_date = current_date - 3 where id = :'b2';
update public.late_fee_rule set applies_to_due_from = current_date where id = :'rule1';
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select is(public.compute_late_fee(:'b2'::uuid), 0::bigint, 'FIN-08: a rule with a start date does not charge challans that were due before it');
reset role;
update public.late_fee_rule set applies_to_due_from = null where id = :'rule1';
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select is(public.compute_late_fee(:'b2'::uuid), 10000::bigint, 'FIN-08: without a start date the same challan is charged');

-- a percentage fee is worked out on the charges, never on late fee already added
reset role;
insert into public.late_fee_rule (tenant_id, campus_id, session_id, grace_days, basis, percentage, effective_from)
values (:'tenant_id', :'campus2_id', :'session_id', 0, 'percentage', 10, '2000-01-01');
update public.fee_challan set due_date = current_date - 5 where id = :'d1';
select public.apply_late_fees(current_date);
select is((select sum(amount_paisa)::bigint from public.fee_ledger where challan_id = :'d1' and entry_type = 'late_fee'), 50000::bigint,
  'FIN-08: the nightly job posts 10% of 5,000');
select is((select net_paisa from public.fee_challan where id = :'d1'), 550000::bigint, 'FIN-08: and the challan now asks for 5,500');
select public.apply_late_fees(current_date + 1);
select is((select sum(amount_paisa)::bigint from public.fee_ledger where challan_id = :'d1' and entry_type = 'late_fee'), 50000::bigint,
  'FIN-08: the next night adds nothing: the fee is not charged on itself');
select is((select count(*)::int from public.fee_challan_line where challan_id = :'d1' and line_type = 'late_fee'), 1, 'FIN-08: one late-fee line per challan');

-- the owner waives a late fee
select id as d1_late from public.fee_ledger where challan_id = :'d1' and entry_type = 'late_fee' \gset
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.reverse_ledger_entry(:'d1_late'::uuid, 'Late fee waived by the owner');
select is((select count(*)::int from public.fee_challan_line where challan_id = :'d1' and line_type = 'late_fee'), 0,
  'FIN-08: reversing a late fee takes it off the challan');
select is((select net_paisa from public.fee_challan where id = :'d1'), 500000::bigint, 'FIN-08: and the challan asks for the fee alone again');
reset role;
select public.apply_late_fees(current_date + 2);
select is((select count(*)::int from public.fee_ledger where challan_id = :'d1' and entry_type = 'late_fee'), 1,
  'FIN-08: a waived late fee is not charged again the next night');

-- ── FIN-09: a payment that is taken back ──────────────────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.ensure_chart_of_accounts();
select challan_no as no_c1, id as c1 from public.fee_challan where enrolment_id = :'ec' and billing_period = :'p1'::date \gset
select public.collect_cash_payment(:'c1'::uuid, 500000, 'rev-1', 'cheque'::public.fee_payment_mode, 'CHQ-0001') as cheque \gset
select (:'cheque'::jsonb ->> 'payment_id') as pay_c, (:'cheque'::jsonb ->> 'receipt_id') as rcpt_c \gset
set constraints all immediate;
set constraints all deferred;
select is((select status::text from public.fee_challan where id = :'c1'), 'paid', 'a cheque pays the first month');
select id as je_c from public.journal_entry where source_kind = 'fee_payment' and source_id = :'pay_c' \gset
select ok(:'je_c'::uuid is not null, 'and the accounts record it');

select set_config('request.jwt.claims', json_build_object('sub', :'owner_uid', 'tenant_id', :'tenant_id', 'app_role', 'accountant',
  'campus_ids', json_build_array(:'campus1_id'))::text, true);
select throws_ok(format($$ select public.reverse_payment(%L, 'Cheque returned unpaid by the bank') $$, :'pay_c'),
  '42501', 'FORBIDDEN', 'FIN-09: an accountant cannot reverse a payment');
select set_config('request.jwt.claims', :'owner_claims', true);
select throws_ok(format($$ select public.reverse_payment(%L, 'bounced') $$, :'pay_c'),
  '23514', 'REASON_TOO_SHORT', 'FIN-09: a reversal needs a real reason');

select public.reverse_payment(:'pay_c'::uuid, 'Cheque returned unpaid by the bank') as rev \gset
select is((select status::text from public.fee_challan where id = :'c1'), 'unpaid', 'FIN-09: the challan is unpaid again');
select is((select count(*)::int from public.fee_payment_allocation where payment_id = :'pay_c'), 0, 'FIN-09: nothing stays settled by the payment');
select is((select jsonb_array_length(reversed_allocations) from public.fee_payment where id = :'pay_c'), 1,
  'FIN-09: what it had settled is kept on the payment for the record');
select ok((select reversed_at is not null and reversed_by = :'owner_uid' and reversal_reason = 'Cheque returned unpaid by the bank'
             from public.fee_payment where id = :'pay_c'), 'FIN-09: the payment is marked reversed, by whom and why');
select ok((select voided_at is not null from public.fee_receipt where id = :'rcpt_c'), 'FIN-09: the receipt is cancelled');
select throws_ok(format($$ select public.print_receipt(%L) $$, :'rcpt_c'), '55000', 'RECEIPT_CANCELLED', 'FIN-09: a cancelled receipt cannot be printed again');
select is(public.student_balance(:'ec'::uuid), 1500000::bigint, 'FIN-09: the student owes all three months again');
select ok((select reversed_by is not null from public.journal_entry where id = :'je_c'), 'FIN-09: the accounts voucher is reversed');
select is(
  (select string_agg(a.code || case when l.debit > 0 then 'Dr' else 'Cr' end, ',' order by a.code)
     from public.journal_line l join public.gl_account a on a.id = l.account_id
    where l.entry_id = (:'rev'::jsonb ->> 'journal_reversal_id')::uuid),
  (select string_agg(a.code || case when l.credit > 0 then 'Dr' else 'Cr' end, ',' order by a.code)
     from public.journal_line l join public.gl_account a on a.id = l.account_id where l.entry_id = :'je_c'),
  'FIN-09: with every line turned round');
select throws_ok(format($$ select public.reverse_payment(%L, 'Cheque returned unpaid by the bank') $$, :'pay_c'),
  '55000', 'PAYMENT_ALREADY_REVERSED', 'FIN-09: a payment is reversed once');
select is(public.apply_advance_credit(:'ec'::uuid, :'c1'::uuid), 0::bigint, 'FIN-09: money from a reversed payment is not used as an advance');
select throws_ok(format($$ select public.allocate_payment(%L) $$, :'pay_c'), '55000', 'PAYMENT_REVERSED', 'FIN-09: and cannot be allocated again');
select is(
  (public.dashboard_summary() ->> 'fee_received_today_paisa')::bigint,
  (select coalesce(sum(amount_paisa), 0)::bigint from public.fee_payment
    where tenant_id = :'tenant_id' and reversed_at is null and value_date = (now() at time zone 'Asia/Karachi')::date),
  'FIN-09: a cheque taken and returned on the same day adds nothing to "received today" on the dashboard');
-- The team's rule for the cash book (FR-K29) is kept: the day the money was taken is not
-- rewritten, the reversal counts against the day it was made.
select is(
  (select count(*)::int from public.v_daily_collection where payment_id = :'pay_c'), 1,
  'FIN-09: the daily collection keeps the receipt on the day it was taken');
select is(
  (select collected_paisa from public.fee_collection_by_month(app.fn_karachi_today(), app.fn_karachi_today())),
  (select coalesce(sum(amount_paisa), 0)::bigint from public.fee_payment
    where tenant_id = :'tenant_id' and reversed_at is null and mode <> 'adjustment'
      and date_trunc('month', value_date) = date_trunc('month', app.fn_karachi_today())),
  'FIN-09: the month''s collection is net of the cheque that was returned in it');
reset role;
select is(
  (select array_agg((e ->> 'amount_paisa')::bigint order by (e ->> 'amount_paisa')::bigint)
     from jsonb_array_elements(app.fn_export_fee_collection('{}'::jsonb, 0, 1000)) e
    where e ->> 'reference_no' in ('CHQ-0001', 'Reversed: Cheque returned unpaid by the bank')),
  array[-500000, 500000]::bigint[],
  'FIN-09: the collection export lists the cheque and, as its own row, the reversal');
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);

-- the Reverse button on the student's ledger does the same
select public.record_payment(:'ec'::uuid, 500000::bigint, 'bank_challan'::public.fee_payment_mode, 'BK-C1') as pay_c2 \gset
select is((select status::text from public.fee_challan where id = :'c1'), 'paid', 'a second payment pays the month again');
select id as led_c2 from public.fee_ledger where source_type = 'fee_payment' and source_id = :'pay_c2' and entry_type = 'payment' \gset
select public.reverse_ledger_entry(:'led_c2'::uuid, 'Entered against the wrong student');
select is((select status::text from public.fee_challan where id = :'c1'), 'unpaid', 'FIN-09: reversing the payment''s ledger entry reopens the challan');
select ok((select reversed_at is not null from public.fee_payment where id = :'pay_c2'), 'FIN-09: and marks the payment reversed');
select is((select count(*)::int from public.fee_ledger where reversal_of_id = :'led_c2'), 1, 'FIN-09: with exactly one reversal on the ledger');

-- cash handed back before the shift is counted is not expected in the drawer
select public.create_cash_counter(:'campus1_id'::uuid, 'Fee desk') as ctr \gset
select public.open_counter_session(:'ctr'::uuid, 0) as shift \gset
select public.collect_cash_payment(:'c1'::uuid, 100000, 'rev-cash') as cash \gset
select is((public.counter_session_totals(:'shift'::uuid) ->> 'cash_total_paisa')::bigint, 100000::bigint, 'cash taken at the counter is expected in the drawer');
select public.reverse_payment((:'cash'::jsonb ->> 'payment_id')::uuid, 'Cash handed back to the parent');
select is((public.counter_session_totals(:'shift'::uuid) ->> 'cash_total_paisa')::bigint, 0::bigint,
  'FIN-09: a cash payment reversed while the shift is open is no longer expected in the drawer');
reset role;
-- as if the shift had been counted and closed an hour before the money was handed back
update public.cash_counter_session
   set status = 'closed', closed_at = now() - interval '1 hour', closed_by = :'owner_uid',
       system_total_paisa = 100000, declared_total_paisa = 100000, variance_paisa = 0
 where id = :'shift';
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select is((public.counter_session_totals(:'shift'::uuid) ->> 'cash_total_paisa')::bigint, 100000::bigint,
  'FIN-09: a shift that was closed and counted before the reversal keeps its figure');

-- ── FIN-05 again: a number issued twice in the past is never guessed at ───────────────────────
reset role;
update public.fee_challan set number_is_shared = true where id in (:'b2', :'d1');
update public.fee_challan set challan_no = :'no_b2' where id = :'d1';
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select throws_ok(format($$ select public.lookup_challan_for_counter(%L) $$, :'no_b2'),
  '21000', 'CHALLAN_NUMBER_SHARED', 'FIN-05: a number carried by two unpaid challans is not guessed at');
select set_config('request.jwt.claims', json_build_object('sub', :'owner_uid', 'tenant_id', :'tenant_id', 'app_role', 'accountant',
  'campus_ids', json_build_array(:'campus2_id'))::text, true);
select is((public.lookup_challan_for_counter(:'no_b2') ->> 'challan_id')::uuid, :'d1'::uuid,
  'FIN-05: an accountant of one campus still finds the one at their campus');

select * from finish();
rollback;
