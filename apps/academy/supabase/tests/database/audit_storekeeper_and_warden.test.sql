-- pgTAP tests for audit step 2.27, part 2 (HR-15): a storekeeper and a hostel warden.
--
-- Before 20270112020000 and 20270112030000 the shop and the hostel had no role of their own: the
-- person who ran the shop was given the accountant's login and a full-time warden a vice
-- principal's. These tests check, for one school with two campuses:
--   * both roles exist, for schools that were there and for a school set up afterwards, and can
--     be given by an owner or a principal;
--   * a hostel warden runs the hostel at their own campus and nowhere else, and does not reach
--     hostel fees or the set-up of blocks and rooms;
--   * a storekeeper keeps stock, moves it between stores and sells at the counter at their own
--     campus and nowhere else, and does not approve purchases, change shop settings or see profit;
--   * every other role has exactly what it had, and the functions that were put back kept their
--     protection.
begin;
select plan(63);

-- ── fixtures ────────────────────────────────────────────────────────────────────────────────

select public.provision_tenant('test-skw-a', 'Store Co', 'owner@skw.test');
select public.provision_tenant('test-skw-b', 'Other Store Co', 'owner@skwb.test');
select id as tenant_id from public.tenant where slug = 'test-skw-a' \gset
select id as tenant_b_id from public.tenant where slug = 'test-skw-b' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as campus_b_id from public.campus where tenant_id = :'tenant_b_id' \gset
insert into public.campus (tenant_id, code, name) values (:'tenant_id', 'SK2', 'Second Campus') returning id as campus2_id \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as class1_id from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset

select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as prin_uid \gset
select gen_random_uuid() as acct_uid \gset
select gen_random_uuid() as sk_uid \gset
select gen_random_uuid() as warden_uid \gset
select gen_random_uuid() as lib_uid \gset
select gen_random_uuid() as adm_uid \gset
select gen_random_uuid() as named_uid \gset
select gen_random_uuid() as teacher_uid \gset
select gen_random_uuid() as b_sk_uid \gset
insert into auth.users (id, email, aud, role, encrypted_password)
select u, 'u' || row_number() over () || '@skw.test', 'authenticated', 'authenticated', 'x'
  from unnest(array[:'owner_uid', :'prin_uid', :'acct_uid', :'sk_uid', :'warden_uid', :'lib_uid', :'adm_uid', :'named_uid', :'teacher_uid', :'b_sk_uid']::uuid[]) u;
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Owner'),
  (:'prin_uid', :'tenant_id', 'principal', 'Principal'),
  (:'acct_uid', :'tenant_id', 'accountant', 'Accountant'),
  (:'sk_uid', :'tenant_id', 'storekeeper', 'Storekeeper'),
  (:'warden_uid', :'tenant_id', 'hostel_warden', 'Warden'),
  (:'lib_uid', :'tenant_id', 'librarian', 'Librarian'),
  (:'adm_uid', :'tenant_id', 'admissions_officer', 'Admissions'),
  (:'named_uid', :'tenant_id', 'class_teacher', 'Teacher And Warden'),
  (:'teacher_uid', :'tenant_id', 'class_teacher', 'Teacher'),
  (:'b_sk_uid', :'tenant_b_id', 'storekeeper', 'Other Storekeeper');
insert into public.staff (tenant_id, campus_id, user_id, employee_code, cnic, gender, full_name)
values (:'tenant_id', :'campus_id', :'named_uid', 'E-SKW-1', '35202-4444444-1', 'male', 'Teacher And Warden') returning id as named_staff \gset

-- psql variables for "act as": the claims a signed-in user of each kind carries.
select json_build_object('sub', :'owner_uid', 'tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id', :'campus2_id'))::text as as_owner \gset
select json_build_object('sub', :'prin_uid', 'tenant_id', :'tenant_id', 'app_role', 'principal', 'campus_ids', json_build_array(:'campus_id'))::text as as_prin \gset
select json_build_object('sub', :'acct_uid', 'tenant_id', :'tenant_id', 'app_role', 'accountant', 'campus_ids', json_build_array(:'campus_id'))::text as as_acct \gset
select json_build_object('sub', :'sk_uid', 'tenant_id', :'tenant_id', 'app_role', 'storekeeper', 'campus_ids', json_build_array(:'campus_id'))::text as as_sk \gset
select json_build_object('sub', :'warden_uid', 'tenant_id', :'tenant_id', 'app_role', 'hostel_warden', 'campus_ids', json_build_array(:'campus_id'))::text as as_warden \gset
select json_build_object('sub', :'lib_uid', 'tenant_id', :'tenant_id', 'app_role', 'librarian', 'campus_ids', json_build_array(:'campus_id'))::text as as_lib \gset
select json_build_object('sub', :'adm_uid', 'tenant_id', :'tenant_id', 'app_role', 'admissions_officer', 'campus_ids', json_build_array(:'campus_id'))::text as as_adm \gset
select json_build_object('sub', :'named_uid', 'tenant_id', :'tenant_id', 'app_role', 'class_teacher', 'campus_ids', json_build_array(:'campus_id'))::text as as_named \gset
select json_build_object('sub', :'teacher_uid', 'tenant_id', :'tenant_id', 'app_role', 'class_teacher', 'campus_ids', json_build_array(:'campus_id'))::text as as_teacher \gset
select json_build_object('sub', :'b_sk_uid', 'tenant_id', :'tenant_b_id', 'app_role', 'storekeeper', 'campus_ids', json_build_array(:'campus_b_id'))::text as as_b_sk \gset

-- ── 1. the roles exist and can be given ──────────────────────────────────────────────────────

select is((select count(*)::int from public.role where tenant_id is null and code in ('storekeeper', 'hostel_warden') and is_system), 2,
  'both roles are in the list every new school is given');
select is((select count(*)::int from public.role where tenant_id = :'tenant_id' and code in ('storekeeper', 'hostel_warden') and is_system), 2,
  'a school set up afterwards has both');
select is((select count(*)::int from public.tenant t
            where (select count(*) from public.role r where r.tenant_id = t.id and r.code in ('storekeeper', 'hostel_warden')) <> 2), 0,
  'and so does every school that was already there');
select ok(app.fn_can_grant_role('owner', 'storekeeper') and app.fn_can_grant_role('principal', 'hostel_warden'), 'an owner or a principal can give them');
select ok(not app.fn_can_grant_role('accountant', 'storekeeper') and not app.fn_can_grant_role('hostel_warden', 'hostel_warden'), 'nobody else can');

set local role authenticated;
select set_config('request.jwt.claims', :'as_owner', true);
select public.invite_user('newstore@skw.test', 'storekeeper', array[:'campus_id'::uuid]) as sk_invite \gset
select public.invite_user('newwarden@skw.test', 'hostel_warden', array[:'campus_id'::uuid]) as warden_invite \gset
reset role;
select is((select string_agg(app_role::text, ',' order by app_role::text) from public.tenant_invitation where tenant_id = :'tenant_id' and email in ('newstore@skw.test', 'newwarden@skw.test')),
  'hostel_warden,storekeeper', 'an owner can invite a storekeeper and a hostel warden');

-- ── set-up by the people who do it today ─────────────────────────────────────────────────────

set local role authenticated;
select set_config('request.jwt.claims', :'as_owner', true);
select public.set_class_level_active(id, false) from public.class_level where tenant_id = :'tenant_id' and code <> '1';
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'class1_id'::uuid, 'A', 40) as section_id \gset
select public.create_student(:'campus_id'::uuid, 'Hostel Boy', '2012-01-01'::date, 'male') as s1 \gset
select public.create_student(:'campus_id'::uuid, 'Shop Girl', '2012-02-01'::date, 'female') as s2 \gset
select public.create_student(:'campus2_id'::uuid, 'Far Away', '2012-03-01'::date, 'male') as s_far \gset
select public.enrol_student(:'section_id'::uuid, :'s1'::uuid) as e1 \gset
select public.enrol_student(:'section_id'::uuid, :'s2'::uuid) as e2 \gset
select public.create_hostel_block(:'campus_id'::uuid, 'IQ', 'Iqbal Block', 'male', 2, 2, 10, 'quad', :'named_staff'::uuid) as block1 \gset
select public.create_hostel_block(:'campus2_id'::uuid, 'JN', 'Jinnah Block', 'male', 1, 2) as block2 \gset
select id as bed1 from public.hostel_bed where tenant_id = :'tenant_id' and bed_code = 'IQ-101-B1' \gset
select public.save_hostel_tariff(:'campus_id'::uuid, 'quad', 800000, 35000, 2000000, '2026-01-01');
select public.create_inv_store(:'campus2_id'::uuid, 'Far Store') as far_store \gset
select public.save_purchase_thresholds('[{"upto_amount": 5000000, "approver_role": "principal"}, {"upto_amount": null, "approver_role": "owner"}]'::jsonb, null, current_date);
select public.create_procurement_vendor('Uniform Traders') as vendor \gset

-- ── 2. the hostel warden ─────────────────────────────────────────────────────────────────────

select set_config('request.jwt.claims', :'as_warden', true);
select is((select string_agg(code, ',' order by code) from public.hostel_block), 'IQ', 'a warden sees the blocks of their campus and not another campus''s');
select lives_ok(format($$ select public.allocate_bed(%L, %L, current_date - 5) $$, :'s1', :'bed1'), 'gives a student a bed');
select is(public.mark_hostel_roll_call(:'campus_id'::uuid, current_date, 'night', jsonb_build_array(jsonb_build_object('student_id', :'s1', 'status', 'present'))), 1,
  'and marks the roll call');
select throws_ok(format($$ select public.mark_hostel_roll_call(%L, current_date, 'night', '[]') $$, :'campus2_id'), '42501', 'FORBIDDEN',
  'but not at a campus that is not theirs');
select throws_ok(format($$ select public.create_hostel_block(%L, 'NW', 'New Block', 'male', 1, 2) $$, :'campus_id'), '42501', 'FORBIDDEN',
  'a warden does not create blocks');
select throws_ok(format($$ select public.add_hostel_room(%L, '199', 2) $$, :'block1'), '42501', 'FORBIDDEN', 'or add rooms');
select is((select count(*)::int from public.hostel_tariff), 0, 'a warden does not see what the hostel charges');
select throws_ok(format($$ select public.save_hostel_tariff(%L, 'quad', 900000, 35000, 2000000, '2026-06-01') $$, :'campus_id'), '42501', 'FORBIDDEN',
  'and cannot change it');
select is((select count(*)::int from public.inv_item) + (select count(*)::int from public.inv_store), 0, 'the hostel role does not open the stores');
select ok(not public.am_i_hostel_warden(), 'the role is not the same thing as being named on a block');

select set_config('request.jwt.claims', :'as_named', true);
select ok(public.am_i_hostel_warden(), 'a teacher named as a block''s warden is told so, so the menu can show the hostel');
select is(public.mark_hostel_roll_call(:'campus_id'::uuid, current_date, 'night', jsonb_build_array(jsonb_build_object('student_id', :'s1', 'status', 'absent'))), 1,
  'and still runs the hostel, as before');
select set_config('request.jwt.claims', :'as_teacher', true);
select ok(not public.am_i_hostel_warden(), 'a teacher named on no block is not');
select is((select count(*)::int from public.hostel_block), 0, 'and sees no hostel');
select throws_ok(format($$ select public.mark_hostel_roll_call(%L, current_date, 'night', '[]') $$, :'campus_id'), '42501', 'FORBIDDEN', 'and cannot mark its roll call');
select set_config('request.jwt.claims', :'as_acct', true);
select throws_ok(format($$ select public.mark_hostel_roll_call(%L, current_date, 'night', '[]') $$, :'campus_id'), '42501', 'FORBIDDEN',
  'an accountant still cannot mark the roll call');
select is((select count(*)::int from public.hostel_tariff), 1, 'and still sees the hostel charges');
reset role;
select ok(not has_function_privilege('anon', 'public.am_i_hostel_warden()', 'execute') and has_function_privilege('authenticated', 'public.am_i_hostel_warden()', 'execute'),
  'only a signed-in user can ask whether they are a warden');

-- ── 3. the storekeeper: stock ────────────────────────────────────────────────────────────────

set local role authenticated;
select set_config('request.jwt.claims', :'as_sk', true);
select public.create_inv_item('SHIRT-26', 'School Shirt', 'uniform', 'pcs', '26', null, null, 5, 120000) as shirt \gset
select is((select name from public.inv_item where id = :'shirt'::uuid), 'School Shirt', 'a storekeeper adds an item');
select lives_ok(format($$ select public.update_inv_item(%L, 'School Shirt 26', 5, 125000, true) $$, :'shirt'), 'and changes its price');
select public.create_inv_store(:'campus_id'::uuid, 'Main Store') as main_store \gset
select public.create_inv_store(:'campus_id'::uuid, 'Shop Counter') as shop \gset
select is((select string_agg(name, ',' order by name) from public.inv_store), 'Main Store,Shop Counter', 'opens stores at their campus, and sees only those');
select throws_ok(format($$ select public.create_inv_store(%L, 'Not Mine') $$, :'campus2_id'), '42501', 'FORBIDDEN', 'not at another campus');
select lives_ok(format($$ select public.post_stock_movement(%L, %L, 'receipt', 20, 90000) $$, :'main_store', :'shirt'), 'takes stock in');
select throws_ok(format($$ select public.post_stock_movement(%L, %L, 'receipt', 20, 90000) $$, :'far_store', :'shirt'), '42501', 'FORBIDDEN',
  'not into another campus''s store');
select is(public.post_stock_variance(:'main_store'::uuid, :'shirt'::uuid, 18, 'DAMAGE'), -2::numeric, 'records a stock count');
select lives_ok(format($$ select public.transfer_stock(%L, %L, %L, 10) $$, :'main_store', :'shop', :'shirt'), 'moves stock from the store to the shop');
select is((select string_agg(s.name || '=' || h.on_hand::int, ',' order by s.name) from public.v_stock_on_hand h join public.inv_store s on s.id = h.store_id where h.item_id = :'shirt'::uuid),
  'Main Store=8,Shop Counter=10', 'and the two balances follow');
select throws_ok(format($$ select public.transfer_stock(%L, %L, %L, 1) $$, :'main_store', :'far_store', :'shirt'), '42501', 'FORBIDDEN',
  'stock is not moved to another campus''s store');
select is((select sum(qty)::int from public.inv_stock_movement where store_id = :'main_store'::uuid), 8, 'and the refused move took nothing out');

-- A purchase: the storekeeper asks, the principal approves, the accountant orders, the storekeeper receives.
select public.create_requisition(:'campus_id'::uuid, 'Winter shirts', jsonb_build_array(jsonb_build_object('item_id', :'shirt', 'description', 'Shirts', 'qty', 30, 'est_unit_cost', 90000))) as req \gset
select public.submit_requisition(:'req'::uuid);
select throws_ok(format($$ select public.approve_requisition(%L) $$, :'req'), '42501', 'FORBIDDEN', 'a storekeeper asks for a purchase and cannot approve it');
select set_config('request.jwt.claims', :'as_prin', true);
select public.approve_requisition(:'req'::uuid, 'ok');
select set_config('request.jwt.claims', :'as_sk', true);
select throws_ok(format($$ select public.convert_to_purchase_order(%L, %L) $$, :'req', :'vendor'), '42501', 'FORBIDDEN', 'or turn it into an order');
select set_config('request.jwt.claims', :'as_acct', true);
select public.convert_to_purchase_order(:'req'::uuid, :'vendor'::uuid) as po \gset
select set_config('request.jwt.claims', :'as_sk', true);
select is((select count(*)::int from public.purchase_order where id = :'po'::uuid), 1, 'the storekeeper sees the order');
select lives_ok(format($$ select public.post_goods_receipt(%L, %L, %L::jsonb) $$, :'po', :'main_store',
  jsonb_build_array(jsonb_build_object('po_line_id', (select id from public.purchase_order_line where po_id = :'po'::uuid), 'qty_received', 30))), 'and receives the goods');
select is((select count(*)::int from public.goods_receipt where po_id = :'po'::uuid) || ' ' || (select on_hand::int from public.v_stock_on_hand where store_id = :'main_store'::uuid and item_id = :'shirt'::uuid),
  '1 38', 'the receipt is on record and in stock');

-- ── 4. the storekeeper: the counter ──────────────────────────────────────────────────────────

select ok(public.get_sale_context(:'s2'::uuid) is not null, 'a storekeeper opens a student at the counter');
select public.create_sale(:'s2'::uuid, jsonb_build_array(jsonb_build_object('item_id', :'shirt', 'qty', 2)), 'cash', :'shop'::uuid) as sale \gset
select is((:'sale'::jsonb ->> 'total_paisa')::bigint, 250000::bigint, 'sells two shirts for cash');
select is(public.get_sale_receipt((:'sale'::jsonb ->> 'sale_id')::uuid) ->> 'serial', :'sale'::jsonb ->> 'serial', 'prints the receipt again');
select lives_ok(format($$ select public.return_sale_items(%L, %L::jsonb) $$, :'sale'::jsonb ->> 'sale_id', jsonb_build_array(jsonb_build_object('item_id', :'shirt', 'qty', 1))),
  'takes one back');
select is((select count(*)::int from public.inv_sale), 2, 'and sees the sale and its return');
select lives_ok(format($$ select public.grant_student_entitlement(%L, %L, 1) $$, :'s2', :'shirt'), 'records what a student''s package includes');
select is((select count(*)::int from public.inv_student_entitlement where student_id = :'s2'::uuid), 1, 'and sees it');
select throws_ok(format($$ select public.create_sale(%L, %L::jsonb, 'cash', %L) $$, :'s_far', jsonb_build_array(jsonb_build_object('item_id', :'shirt', 'qty', 1)), :'shop'), '42501', 'FORBIDDEN',
  'a student of another campus is not served');
select throws_ok(format($$ select public.get_sale_context(%L) $$, :'s_far'), '42501', 'FORBIDDEN', 'or opened');

-- ── 5. what a storekeeper does not get ───────────────────────────────────────────────────────

select throws_ok($$ select public.set_inv_return_window(30) $$, '42501', 'FORBIDDEN', 'a storekeeper does not change how long returns are taken');
select throws_ok($$ select * from public.inventory_profit(current_date - 1, current_date + 1) $$, '42501', 'FORBIDDEN', 'or see what the shop earns');
select throws_ok($$ select public.save_purchase_thresholds('[{"upto_amount": null, "approver_role": "owner"}]'::jsonb, null, current_date) $$, '42501', 'FORBIDDEN',
  'or decide who approves purchases');
select is((select count(*)::int from public.hostel_block) + (select count(*)::int from public.fee_ledger) + (select count(*)::int from public.purchase_threshold), 0,
  'the hostel, the fee ledger and the approval limits stay closed');

select set_config('request.jwt.claims', :'as_b_sk', true);
select is((select count(*)::int from public.inv_item) + (select count(*)::int from public.inv_store) + (select count(*)::int from public.inv_sale), 0,
  'a storekeeper of another school sees none of it');
select throws_ok(format($$ select public.post_stock_movement(%L, %L, 'receipt', 1, 1) $$, :'main_store', :'shirt'), 'P0002', 'STORE_NOT_FOUND',
  'and cannot touch its stock');

-- ── 6. everyone else has what they had ───────────────────────────────────────────────────────

select set_config('request.jwt.claims', :'as_lib', true);
select lives_ok($$ select public.create_inv_item('BOOK-ENG1', 'English Book 1', 'textbook', 'pcs', null, null, null, 0, 65000) $$, 'a librarian still keeps stock');
select throws_ok(format($$ select public.transfer_stock(%L, %L, %L, 1) $$, :'main_store', :'shop', :'shirt'), '42501', 'FORBIDDEN', 'still does not move it between stores');
select throws_ok(format($$ select public.get_sale_context(%L) $$, :'s2'), '42501', 'FORBIDDEN', 'and still does not sell');
select set_config('request.jwt.claims', :'as_adm', true);
select ok(public.get_sale_context(:'s2'::uuid) is not null, 'an admissions officer still sells at the counter');
select throws_ok($$ select public.create_inv_item('PEN', 'Pen', 'consumable') $$, '42501', 'FORBIDDEN', 'and still does not keep stock');
select set_config('request.jwt.claims', :'as_teacher', true);
select is((select count(*)::int from public.inv_item), 0, 'a teacher still sees no stock');
select throws_ok($$ select public.create_inv_item('PEN', 'Pen', 'consumable') $$, '42501', 'FORBIDDEN', 'and adds none');

-- ── 7. the functions that were put back are as protected as before ───────────────────────────

reset role;
with f as (
  select p.oid, p.proname, p.prosecdef, p.proconfig, pg_get_functiondef(p.oid) as def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname in ('create_inv_item', 'update_inv_item', 'create_inv_store', 'post_goods_receipt', 'post_stock_variance', 'post_stock_movement',
                       'transfer_stock', 'create_sale', 'get_sale_context', 'grant_student_entitlement', 'return_sale_items', 'get_sale_receipt')
)
select is(
  (select count(*)::int from f
    where (length(def) - length(replace(def, '''storekeeper''', ''))) / length('''storekeeper''') = 1
      and prosecdef and proconfig @> array['search_path=""']
      and has_function_privilege('authenticated', oid, 'execute')
      and not has_function_privilege('anon', oid, 'execute')),
  12, 'all twelve name the storekeeper once, still run with a fixed search path, and are still closed to anonymous callers');

select * from finish();
rollback;
