-- pgTAP tests for audit step 3.32b (ACADEMY_AUDIT.md: FIN-11, HR-14, HR-19).
--
-- Library fines reach the accounts and the cashier's shift; the accounts can be compared with the
-- records they are posted from and the year is closed by the owner on top of a clean comparison;
-- stock is costed at a moving average and a sale keeps the cost of the day it was made.
begin;
select plan(46);

select app.fn_karachi_today() as today \gset

-- ── fixtures ─────────────────────────────────────────────────────────────────
select public.provision_tenant('test-audit332b-a', 'Audit 332b A', 'owner@audit332b-a.test');
select id as tenant_id from public.tenant where slug = 'test-audit332b-a' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as class1_id from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
select public.provision_tenant('test-audit332b-z', 'Audit 332b Z', 'owner@audit332b-z.test');
select id as tenant_z from public.tenant where slug = 'test-audit332b-z' \gset

select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as acct_uid \gset
insert into auth.users (id, email, aud, role, encrypted_password) values
  (:'owner_uid', 'o@audit332b-a.test', 'authenticated', 'authenticated', 'x'), (:'acct_uid', 'a@audit332b-a.test', 'authenticated', 'authenticated', 'x');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Owner'), (:'acct_uid', :'tenant_id', 'accountant', 'Accountant');
insert into public.user_campus (user_id, tenant_id, campus_id) values (:'acct_uid', :'tenant_id', :'campus_id');

select json_build_object('sub', :'owner_uid', 'tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text as owner_claims \gset
select json_build_object('sub', :'acct_uid', 'tenant_id', :'tenant_id', 'app_role', 'accountant', 'campus_ids', json_build_array(:'campus_id'))::text as acct_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'principal', 'campus_ids', json_build_array(:'campus_id'))::text as principal_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'campus_id'))::text as teacher_claims \gset
select json_build_object('tenant_id', :'tenant_z', 'app_role', 'owner')::text as owner_z_claims \gset

set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.set_class_level_active(id, false) from public.class_level where tenant_id = :'tenant_id' and code <> '1';
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'class1_id'::uuid, 'A', 30) as sec \gset
select public.create_student(:'campus_id'::uuid, 'Ayesha Khan', '2015-01-01'::date, 'female') as stu \gset
select public.enrol_student(:'sec'::uuid, :'stu'::uuid) as enr \gset
select public.ensure_chart_of_accounts();
select public.create_cash_counter(:'campus_id'::uuid, 'Front desk') as counter_id \gset
select public.create_inv_item('SHIRT-32', 'School Shirt', 'uniform', 'pcs', '32', null, null, 0, 150000) as shirt \gset
select public.create_inv_store(:'campus_id'::uuid, 'Main Store') as store \gset

-- Three library loans with fines: three nightly rows on the first, one row on each of the others.
reset role;
insert into public.library_title (tenant_id, title) values (:'tenant_id', 'Physics X') returning id as tx \gset
insert into public.library_copy (tenant_id, campus_id, title_id, accession_no, barcode, status)
select :'tenant_id', :'campus_id', :'tx', 'ACC-' || n, 'BC' || n, 'issued' from generate_series(1, 3) n;
insert into public.library_loan (tenant_id, campus_id, copy_id, borrower_id, borrower_role, issued_at, due_on, policy_snapshot)
select :'tenant_id', :'campus_id', c.id, :'stu'::uuid, 'student', now() - interval '20 days', :'today'::date - 5, '{}'::jsonb
  from public.library_copy c where c.tenant_id = :'tenant_id';
select l.id as loan1 from public.library_loan l join public.library_copy c on c.id = l.copy_id where c.tenant_id = :'tenant_id' and c.barcode = 'BC1' \gset
select l.id as loan2 from public.library_loan l join public.library_copy c on c.id = l.copy_id where c.tenant_id = :'tenant_id' and c.barcode = 'BC2' \gset
select l.id as loan3 from public.library_loan l join public.library_copy c on c.id = l.copy_id where c.tenant_id = :'tenant_id' and c.barcode = 'BC3' \gset
insert into public.library_fine (tenant_id, campus_id, loan_id, borrower_id, accrual_date, days_overdue, amount)
select :'tenant_id', :'campus_id', :'loan1'::uuid, :'stu'::uuid, :'today'::date - 3 + n, n, 1000 from generate_series(1, 3) n;
insert into public.library_fine (tenant_id, campus_id, loan_id, borrower_id, accrual_date, days_overdue, amount) values
  (:'tenant_id', :'campus_id', :'loan2'::uuid, :'stu'::uuid, :'today'::date, 5, 2500),
  (:'tenant_id', :'campus_id', :'loan3'::uuid, :'stu'::uuid, :'today'::date, 5, 4000);

-- ── HR-14: library fines in the accounts and in the shift ────────────────────
select ok(
  not has_function_privilege('authenticated', 'app.fn_gl_post_library_fines(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.settle_library_fines(uuid, uuid, uuid)', 'execute'),
  'HR-14: posting fines to the accounts is not callable from the API, and settling needs a sign-in'
);

set local role authenticated;
select set_config('request.jwt.claims', :'acct_claims', true);
select public.open_counter_session(:'counter_id'::uuid, 0) as shift \gset
select is(public.settle_library_fines(:'stu'::uuid, :'loan1'::uuid), 3000::bigint, 'HR-14: the accountant takes the fine for three nights of one loan');
select is((select count(distinct settlement_id)::int from public.library_fine where loan_id = :'loan1'), 1, 'HR-14: the three rows are one settlement');
select is((select count(distinct counter_session_id)::int || '/' || bool_and(counter_session_id = :'shift')::text from public.library_fine where loan_id = :'loan1'), '1/true',
  'HR-14: and it belongs to the shift of the cashier who took the money');
select settlement_id as settle1 from public.library_fine where loan_id = :'loan1' limit 1 \gset
select is(
  (select string_agg(a.code || ':' || l.debit || ':' || l.credit, ' ' order by a.code)
     from public.journal_entry e join public.journal_line l on l.entry_id = e.id join public.gl_account a on a.id = l.account_id
    where e.source_kind = 'library_fine' and e.source_id = :'settle1'),
  '1000:3000:0 4900:0:3000', 'HR-14: the settlement is in the accounts once: cash against other income');
select is((public.counter_session_totals(:'shift'::uuid) ->> 'cash_total_paisa')::bigint, 3000::bigint, 'HR-14: the shift expects the fine in the drawer');
select is((public.counter_session_totals(:'shift'::uuid) ->> 'receipt_count')::int, 1, 'HR-14: as one receipt');
select is(public.settle_library_fines(:'stu'::uuid, :'loan2'::uuid), 2500::bigint, 'HR-14: a second settlement');
select is((public.counter_session_totals(:'shift'::uuid) ->> 'library_fine_cash_paisa')::bigint, 5500::bigint, 'HR-14: both are in the shift');
select is((select count(*)::int from public.journal_entry where source_kind = 'library_fine'), 2, 'HR-14: and each has its own entry in the accounts');

-- The owner has no shift open: the fine still reaches the accounts.
select set_config('request.jwt.claims', :'owner_claims', true);
select is(public.settle_library_fines(:'stu'::uuid, :'loan3'::uuid), 4000::bigint, 'HR-14: the owner settles a fine without a shift');
select is((select counter_session_id from public.library_fine where loan_id = :'loan3'), null, 'HR-14: it belongs to no shift');
select is((select count(*)::int from public.journal_entry where source_kind = 'library_fine'), 3, 'HR-14: and is in the accounts all the same');
select is((select missing || '/' || items from public.ledger_reconciliation() where source = 'library_fine'), '0/3', 'HR-14: the comparison finds all three settlements in the accounts');
select is(public.post_ledger_backfill(), 0, 'HR-14: posting past records again posts nothing twice');

-- ── HR-19: moving average cost, and cost at the time of sale ─────────────────
select set_config('request.jwt.claims', :'acct_claims', true);
select public.post_stock_movement(:'store'::uuid, :'shirt'::uuid, 'receipt', 100, 90000);
select is((select avg_cost_paisa from public.inv_item where id = :'shirt'), 90000::bigint, 'HR-19: the first purchase sets the cost');
select public.post_stock_movement(:'store'::uuid, :'shirt'::uuid, 'receipt', 100, 110000);
select is((select avg_cost_paisa from public.inv_item where id = :'shirt'), 100000::bigint, 'HR-19: a second purchase moves it to the average of what is on hand');

-- Ten shirts sold at PKR 1,500 while a shirt costs PKR 1,000.
select public.create_sale(:'stu'::uuid, jsonb_build_array(jsonb_build_object('item_id', :'shirt', 'qty', 10)), 'cash') as sale \gset
reset role;
select is((select unit_cost from public.inv_stock_movement where ref_table = 'inv_sale' and ref_id = (:'sale'::jsonb ->> 'sale_id')::uuid), 100000::bigint,
  'HR-19: the sale keeps what a shirt cost on the day it was sold');
set local role authenticated;
select set_config('request.jwt.claims', :'acct_claims', true);

-- A dearer purchase afterwards: 190 on hand at 1,000 and 100 arriving at 1,300.
select public.post_stock_movement(:'store'::uuid, :'shirt'::uuid, 'receipt', 100, 130000);
select is((select avg_cost_paisa from public.inv_item where id = :'shirt'), 110345::bigint, 'HR-19: a later purchase is averaged with the stock on hand, not with everything ever bought');
select is(
  (select qty_sold || ' ' || revenue_paisa || ' ' || cost_paisa || ' ' || profit_paisa from public.inventory_profit(:'today'::date - 1, :'today'::date + 1) where item_id = :'shirt'),
  '10 1500000 1000000 500000', 'HR-19: profit on the earlier sale is unchanged by the later purchase price');
select public.post_stock_movement(:'store'::uuid, :'shirt'::uuid, 'receipt', 5);
reset role;
select is((select avg_cost_paisa from public.inv_item where id = :'shirt'), 110345::bigint, 'HR-19: goods received without a cost do not move the average');
select is((select unit_cost from public.inv_stock_movement where item_id = :'shirt' order by moved_at desc limit 1), 110345::bigint, 'HR-19: and are valued at it');
select is(app.fn_item_average_cost(:'shirt'::uuid), 110345::bigint, 'HR-19: the cost of an item is its moving average');
set local role authenticated;
select set_config('request.jwt.claims', :'acct_claims', true);
-- Everything goes out; the next purchase starts the average again.
select public.post_stock_movement(:'store'::uuid, :'shirt'::uuid, 'issue', 295);
select public.post_stock_movement(:'store'::uuid, :'shirt'::uuid, 'receipt', 10, 150000);
select is((select avg_cost_paisa from public.inv_item where id = :'shirt'), 150000::bigint, 'HR-19: with nothing on hand, the next purchase sets the cost afresh');
reset role;
select ok(not has_function_privilege('authenticated', 'app.tg_inv_movement_cost()', 'execute'), 'HR-19: the costing rule is not callable from the API');

-- ── FIN-11: the accounts against the records, and the year close ─────────────
select ok(
  not has_function_privilege('anon', 'public.ledger_reconciliation(date)', 'execute')
  and not has_function_privilege('anon', 'public.close_financial_year(date, boolean)', 'execute'),
  'FIN-11: neither the comparison nor the year close is open to someone who is not signed in'
);
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'close_financial_year'), 1,
  'FIN-11: the old one-argument year close is gone');

set local role authenticated;
select set_config('request.jwt.claims', :'teacher_claims', true);
select throws_ok($$ select * from public.ledger_reconciliation() $$, '42501', 'FORBIDDEN', 'FIN-11: a teacher cannot read the comparison');
select set_config('request.jwt.claims', :'owner_z_claims', true);
select is_empty($$ select * from public.ledger_reconciliation() $$, 'FIN-11: a school that keeps no accounts here has nothing to compare');
select set_config('request.jwt.claims', :'principal_claims', true);
select is((select missing || '/' || items from public.ledger_reconciliation() where source = 'shop_sale'), '0/1', 'FIN-11: a principal reads it: the shop sale is in the accounts');

-- A bank payment taken while the Bank account is switched off is recorded for the family but
-- never reaches the accounts. Nothing said so before.
reset role;
update public.gl_account set is_active = false where tenant_id = :'tenant_id' and code = '1010';
set local role authenticated;
select set_config('request.jwt.claims', :'acct_claims', true);
select public.post_ledger_entry(:'enr'::uuid, 'charge', 500000::bigint, 'debit', null, :'today'::date - 3);
select public.record_payment(:'enr'::uuid, 500000::bigint, 'bank_challan', 'SLIP-9', :'today'::date - 3) as pay_bank \gset
-- Posting to the accounts runs when the payment is saved; in this one transaction, that is now.
set constraints all immediate;
set constraints all deferred;
select is((select count(*)::int from public.journal_entry where source_kind = 'fee_payment' and source_id = :'pay_bank'), 0, 'FIN-11: the payment did not reach the accounts');
select is(
  (select items || ' ' || missing || ' ' || missing_paisa || ' ' || oldest_missing from public.ledger_reconciliation() where source = 'fee_payment'),
  '1 1 500000 ' || (:'today'::date - 3)::text, 'FIN-11: the comparison says so: one payment, its amount and since when');
select is((select missing from public.ledger_reconciliation(:'today'::date - 4) where source = 'fee_payment'), null, 'FIN-11: and only counts records up to the date asked for');

select throws_ok(format($$ select public.close_financial_year(%L) $$, :'today'::date - 1), '42501', 'FORBIDDEN', 'FIN-11: the accountant alone cannot close the year');
select set_config('request.jwt.claims', :'owner_claims', true);
select throws_ok(format($$ select public.close_financial_year(%L) $$, :'today'::date - 1), '55000', 'UNPOSTED_ITEMS',
  'FIN-11: the owner cannot close a year while records are missing from the accounts');
select is((select locked_through from public.gl_setting where tenant_id = :'tenant_id'), null, 'FIN-11: the refused close locked nothing');
select lives_ok(format($$ select public.close_financial_year(%L, true) $$, :'today'::date - 2), 'FIN-11: unless the owner accepts closing without them');
select is((select locked_through from public.gl_setting where tenant_id = :'tenant_id'), :'today'::date - 2, 'FIN-11: which closes the books through that day');

-- The account is switched back on: closing posts what was missing, then closes.
reset role;
update public.gl_account set is_active = true where tenant_id = :'tenant_id' and code = '1010';
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select lives_ok(format($$ select public.close_financial_year(%L) $$, :'today'::date - 1), 'FIN-11: with the account back, the close goes through');
select is((select count(*)::int from public.journal_entry where source_kind = 'fee_payment' and source_id = :'pay_bank'), 1, 'FIN-11: because it first posted the payment that was missing');
select is((select coalesce(sum(missing), 0)::int from public.ledger_reconciliation()), 0, 'FIN-11: nothing is missing from the accounts now');
select is((select locked_through from public.gl_setting where tenant_id = :'tenant_id'), :'today'::date - 1, 'FIN-11: and the books are closed through the year end');

-- A payment taken back: its entry in the accounts is taken back with it, and the comparison checks that.
select set_config('request.jwt.claims', :'acct_claims', true);
select public.record_payment(:'enr'::uuid, 100000::bigint, 'cash') as pay_cash \gset
set constraints all immediate;
set constraints all deferred;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.reverse_payment(:'pay_cash'::uuid, 'Entered against the wrong child');
select is((select items || '/' || missing from public.ledger_reconciliation() where source = 'fee_payment_reversal'), '1/0',
  'FIN-11: a reversed payment whose entry was reversed too is counted and not reported');

-- A payment taken back before it ever reached the accounts stays out of them.
reset role;
update public.gl_account set is_active = false where tenant_id = :'tenant_id' and code = '1010';
set local role authenticated;
select set_config('request.jwt.claims', :'acct_claims', true);
select public.record_payment(:'enr'::uuid, 50000::bigint, 'bank_challan', 'SLIP-10') as pay_gone \gset
set constraints all immediate;
set constraints all deferred;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.reverse_payment(:'pay_gone'::uuid, 'The slip was for another school');
reset role;
update public.gl_account set is_active = true where tenant_id = :'tenant_id' and code = '1010';
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select is(public.post_ledger_backfill(), 0, 'FIN-11: a payment taken back before it reached the accounts is not posted afterwards');
select is((select items || '/' || missing from public.ledger_reconciliation() where source = 'fee_payment'), '1/0',
  'FIN-11: and is not reported as missing: only the payment that stands is compared');

-- Entries cannot be edited, so the state an older reversal could leave behind is built here with
-- the rule switched off for one statement.
reset role;
alter table public.journal_entry disable trigger journal_entry_immutable;
update public.journal_entry set reversed_by = null where source_kind = 'fee_payment' and source_id = :'pay_cash';
alter table public.journal_entry enable trigger journal_entry_immutable;
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select is((select items || '/' || missing || '/' || missing_paisa from public.ledger_reconciliation() where source = 'fee_payment_reversal'), '1/1/100000',
  'FIN-11: one whose entry still stands in the accounts is reported');

select * from finish();
rollback;
