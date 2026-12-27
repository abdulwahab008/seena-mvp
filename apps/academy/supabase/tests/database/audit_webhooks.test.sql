-- Audit step 2.29: webhooks and public endpoints (API-08, API-12, HR-21).
-- Each block performs the attack the finding describes and expects it to fail, then checks that
-- the legitimate flow beside it still works. (API-09 is tested where the two functions already
-- were: public_enquiry_form and public_certificate_verification.)
begin;
select plan(64);

-- ── two schools ────────────────────────────────────────────────────────────────────────────────
select public.provision_tenant('test-hooks-a', 'Hooks A', 'owner@hooksa.test');
select public.provision_tenant('test-hooks-b', 'Hooks B', 'owner@hooksb.test');
select id as ta from public.tenant where slug = 'test-hooks-a' \gset
select id as tb from public.tenant where slug = 'test-hooks-b' \gset
select id as ca from public.campus where tenant_id = :'ta' \gset
select id as cb from public.campus where tenant_id = :'tb' \gset
select id as sa from public.academic_session where tenant_id = :'ta' \gset
select id as sb from public.academic_session where tenant_id = :'tb' \gset
select id as cla from public.class_level where tenant_id = :'ta' and code = '1' \gset
select id as clb from public.class_level where tenant_id = :'tb' and code = '1' \gset
select gen_random_uuid() as ua \gset
select gen_random_uuid() as ub \gset
insert into auth.users (id, email, aud, role, encrypted_password) values
  (:'ua', 'o@hooksa.test', 'authenticated', 'authenticated', 'x'), (:'ub', 'o@hooksb.test', 'authenticated', 'authenticated', 'x');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'ua', :'ta', 'owner', 'Owner A'), (:'ub', :'tb', 'owner', 'Owner B');

-- ══ 1. Payment webhook (API-08) ════════════════════════════════════════════════════════════════

-- 1a. Which server variable may be named as the signing key.
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'ua', 'tenant_id', :'ta', 'app_role', 'owner', 'campus_ids', json_build_array(:'ca'))::text, true);
select throws_ok($$ select public.upsert_payment_gateway_config('jazzcash', 'MC-A', 'NEXT_PUBLIC_SUPABASE_URL') $$, 'SECRET_REF_MUST_START_WITH_PAY_SECRET',
  'API-08: an owner cannot name a variable whose value is public as the signing key');
select throws_ok($$ select public.upsert_payment_gateway_config('jazzcash', 'MC-A', 'SUPABASE_SERVICE_ROLE_KEY') $$, 'SECRET_REF_MUST_START_WITH_PAY_SECRET',
  'API-08: nor the server''s own database key');
select throws_ok($$ select public.upsert_payment_gateway_config('jazzcash', 'MC-A', 'PAY_SECRET_') $$, 'SECRET_REF_MUST_START_WITH_PAY_SECRET', 'API-08: the prefix alone is not a name');
select throws_ok($$ select public.upsert_payment_gateway_config('jazzcash', 'MC-A', 'pay_secret_jazzcash') $$, 'SECRET_REF_MUST_START_WITH_PAY_SECRET', 'API-08: nor is it accepted in small letters');
select throws_ok($$ select public.upsert_payment_gateway_config('jazzcash', 'MC-A', 'XPAY_SECRET_JAZZCASH') $$, 'SECRET_REF_MUST_START_WITH_PAY_SECRET', 'API-08: the name must start with the prefix, not just contain it');
select throws_ok($$ select public.upsert_payment_gateway_config('jazzcash', 'MC-A', null) $$, 'SECRET_REF_MUST_START_WITH_PAY_SECRET', 'API-08: and a name is required');
select lives_ok($$ select public.upsert_payment_gateway_config('jazzcash', 'MC-A', 'PAY_SECRET_JAZZCASH') $$, 'a name under the prefix is saved');
reset role;
select throws_ok(format($$ insert into public.payment_gateway_config (tenant_id, gateway, merchant_id, secret_ref) values (%L, 'easypaisa', 'MC-A2', 'DATABASE_URL') $$, :'ta'),
  '23514', null, 'API-08: the table itself refuses another name, whoever writes the row');

-- 1b. A school with two students who owe a challan each, and another school with one.
set local role authenticated;
select public.set_class_level_active(id, false) from public.class_level where tenant_id = :'ta' and code <> '1';
select public.create_section(:'ca'::uuid, :'sa'::uuid, :'cla'::uuid, 'A', 20) as seca \gset
select public.seed_default_fee_heads(:'ta'::uuid);
select id as tuition_a from public.fee_head where tenant_id = :'ta' and code = 'TUITION' \gset
select public.create_draft_structure(:'ca'::uuid, :'sa'::uuid) as stra \gset
select public.add_structure_line(:'stra'::uuid, :'cla'::uuid, :'tuition_a'::uuid, 500000::bigint, 'monthly'::public.fee_frequency);
select public.publish_fee_structure(:'stra'::uuid);
select public.create_student(:'ca'::uuid, 'Hook A One', '2015-01-01'::date, 'male') as a1 \gset
select public.enrol_student(:'seca'::uuid, :'a1'::uuid) as ea1 \gset
select public.create_student(:'ca'::uuid, 'Hook A Two', '2015-02-01'::date, 'female') as a2 \gset
select public.enrol_student(:'seca'::uuid, :'a2'::uuid) as ea2 \gset
select public.generate_challans(:'ca'::uuid, :'sa'::uuid, (date_trunc('month', current_date)::date + 14), false);

select set_config('request.jwt.claims', json_build_object('sub', :'ub', 'tenant_id', :'tb', 'app_role', 'owner', 'campus_ids', json_build_array(:'cb'))::text, true);
select public.set_class_level_active(id, false) from public.class_level where tenant_id = :'tb' and code <> '1';
select public.create_section(:'cb'::uuid, :'sb'::uuid, :'clb'::uuid, 'A', 20) as secb \gset
select public.seed_default_fee_heads(:'tb'::uuid);
select id as tuition_b from public.fee_head where tenant_id = :'tb' and code = 'TUITION' \gset
select public.create_draft_structure(:'cb'::uuid, :'sb'::uuid) as strb \gset
select public.add_structure_line(:'strb'::uuid, :'clb'::uuid, :'tuition_b'::uuid, 500000::bigint, 'monthly'::public.fee_frequency);
select public.publish_fee_structure(:'strb'::uuid);
select public.create_student(:'cb'::uuid, 'Hook B One', '2015-01-01'::date, 'male') as b1 \gset
select public.enrol_student(:'secb'::uuid, :'b1'::uuid) as eb1 \gset
select public.generate_challans(:'cb'::uuid, :'sb'::uuid, (date_trunc('month', current_date)::date + 14), false);
select public.upsert_payment_gateway_config('jazzcash', 'MC-B', 'PAY_SECRET_JAZZCASH');
reset role;

select id as cha1 from public.fee_challan where enrolment_id = :'ea1' \gset
select id as cha2 from public.fee_challan where enrolment_id = :'ea2' \gset
select id as chb1 from public.fee_challan where enrolment_id = :'eb1' \gset
insert into public.payment_intent (tenant_id, campus_id, enrolment_id, challan_id, gateway, gateway_ref, amount_paisa, expires_at) values
  (:'ta', :'ca', :'ea1', :'cha1', 'jazzcash', 'REF-A-1', 500000, now() + interval '30 minutes'),
  (:'ta', :'ca', :'ea2', :'cha2', 'jazzcash', 'REF-A-2', 500000, now() + interval '30 minutes'),
  (:'tb', :'cb', :'eb1', :'chb1', 'jazzcash', 'REF-B-1', 500000, now() + interval '30 minutes');

-- 1c. A transaction id belongs to the school it was signed for. The once-only rule used to be
-- "one event per gateway and id" across all schools: a second school whose gateway issued the same
-- id had its payment dropped as a repeat of the first school's.
set local role service_role;
select public.ingest_payment_webhook(:'ta'::uuid, 'jazzcash', 'TXN-SAME-1', '{"gateway_ref":"REF-A-1","status":"success","amount_paisa":500000}'::jsonb, '{"a":1}', true) as pa \gset
select public.ingest_payment_webhook(:'tb'::uuid, 'jazzcash', 'TXN-SAME-1', '{"gateway_ref":"REF-B-1","status":"success","amount_paisa":500000}'::jsonb, '{"b":1}', true) as pb \gset
select public.ingest_payment_webhook(:'tb'::uuid, 'jazzcash', 'TXN-SAME-1', '{"gateway_ref":"REF-B-1","status":"success","amount_paisa":500000}'::jsonb, '{"b":1}', true) as pb2 \gset
reset role;
select is(:'pa'::jsonb ->> 'result', 'processed', 'the first school''s payment is posted');
select is(:'pb'::jsonb ->> 'result', 'processed', 'API-08: a second school''s payment under the same transaction id is posted too, not dropped as a repeat');
select is(:'pb2'::jsonb ->> 'result', 'duplicate', 'the same notice again for the same school is still a repeat');
select is((select count(*)::int from public.fee_payment where tenant_id = :'tb' and reference_no = 'TXN-SAME-1'), 1, 'the second school has exactly one payment');
select is((select count(*)::int from public.fee_payment where tenant_id = :'ta' and reference_no = 'TXN-SAME-1'), 1, 'and so has the first');
select is((select status::text from public.fee_challan where id = :'chb1'), 'paid', 'the second school''s challan is paid');

-- 1d. A verified notice must say which school and which transaction.
set local role service_role;
select throws_ok(format($$ select public.ingest_payment_webhook(null, 'jazzcash', 'TXN-X', '{"gateway_ref":"REF-A-2","status":"success","amount_paisa":500000}'::jsonb, '{}', true) $$),
  'TENANT_AND_TXN_REQUIRED', 'API-08: a verified notice with no school is refused');
select throws_ok(format($$ select public.ingest_payment_webhook(%L, 'jazzcash', '  ', '{"gateway_ref":"REF-A-2","status":"success","amount_paisa":500000}'::jsonb, '{}', true) $$, :'ta'),
  'TENANT_AND_TXN_REQUIRED', 'API-08: and so is one with no transaction id');

-- 1e. "Paid", with no amount. It used to be marked processed and forgotten: nothing posted, nobody
-- told, and the corrected notice was then dropped because the id was taken.
select public.ingest_payment_webhook(:'ta'::uuid, 'jazzcash', 'TXN-A-2', '{"gateway_ref":"REF-A-2","status":"success"}'::jsonb, '{"a":2}', true) as na \gset
select public.ingest_payment_webhook(:'ta'::uuid, 'jazzcash', 'TXN-A-2', '{"gateway_ref":"REF-A-2","status":"paid","amount_paisa":0}'::jsonb, '{"a":3}', true) as nb \gset
select public.ingest_payment_webhook(:'ta'::uuid, 'jazzcash', 'TXN-A-2', '{"gateway_ref":"REF-A-2","status":"paid","amount_paisa":"lots"}'::jsonb, '{"a":4}', true) as nc \gset
reset role;
select is(array[:'na'::jsonb ->> 'result', :'nb'::jsonb ->> 'result', :'nc'::jsonb ->> 'result'], array['rejected', 'rejected', 'rejected'],
  'API-08: a "paid" notice with no amount, a zero amount or a word for an amount is refused, and the caller is told');
select is((select count(*)::int from public.payment_webhook_event where tenant_id = :'ta' and gateway_txn_id = 'TXN-A-2' and status = 'rejected' and error_text = 'INVALID_AMOUNT'), 3,
  'each refused notice is kept, marked refused, with the reason');
select is((select count(*)::int from public.fee_payment where tenant_id = :'ta' and reference_no = 'TXN-A-2'), 0, 'nothing was posted');
select is((select status from public.payment_intent where gateway_ref = 'REF-A-2'), 'initiated', 'the intent is still waiting');
select is((select count(*)::int from public.payment_alert where tenant_id = :'ta' and kind = 'invalid_amount' and resolved_at is null), 1,
  'API-08: the accountant has one open alert for it, not one for every retry');
select is((select expected_paisa from public.payment_alert where tenant_id = :'ta' and kind = 'invalid_amount'), 500000::bigint, 'the alert says what was expected');
select is((select received_paisa from public.payment_alert where tenant_id = :'ta' and kind = 'invalid_amount'), null::bigint, 'and that no amount was received');

set local role service_role;
select public.ingest_payment_webhook(:'ta'::uuid, 'jazzcash', 'TXN-A-2', '{"gateway_ref":"REF-A-2","status":"success","amount_paisa":500000}'::jsonb, '{"a":5}', true) as nd \gset
select public.ingest_payment_webhook(:'ta'::uuid, 'jazzcash', 'TXN-A-2', '{"gateway_ref":"REF-A-2","status":"success","amount_paisa":500000}'::jsonb, '{"a":5}', true) as ne \gset
reset role;
select is(:'nd'::jsonb ->> 'result', 'processed', 'API-08: the gateway''s corrected notice, under the same transaction id, is accepted');
select is(:'ne'::jsonb ->> 'result', 'duplicate', 'and after that the id is used up');
select is((select count(*)::int from public.fee_payment where tenant_id = :'ta' and reference_no = 'TXN-A-2'), 1, 'exactly one payment is posted');
select is((select status::text from public.fee_challan where id = :'cha2'), 'paid', 'and the challan is paid');

-- 1f. The lists of states and alert kinds are enforced, and were checked against old rows.
select throws_ok(format($$ insert into public.payment_webhook_event (tenant_id, gateway, gateway_txn_id, raw_body_sha256, signature_valid, status) values (%L, 'jazzcash', 'TXN-Z', 'x', true, 'whatever') $$, :'ta'),
  '23514', null, 'an event cannot be put in a state that is not on the list');
select throws_ok(format($$ insert into public.payment_alert (tenant_id, campus_id, kind) values (%L, %L, 'whatever') $$, :'ta', :'ca'),
  '23514', null, 'nor an alert given a kind that is not on the list');
select is((select count(*)::int from pg_constraint where conname in ('payment_webhook_event_status_allowed', 'payment_alert_kind_allowed') and convalidated), 2,
  'both lists were checked against the rows that were already there');
select is((select count(*)::int from pg_indexes where schemaname = 'public' and indexname = 'payment_webhook_txn_uq'), 0, 'the all-schools index is gone');
select ok((select indexdef like '%(tenant_id, gateway, gateway_txn_id)%' from pg_indexes where schemaname = 'public' and indexname = 'payment_webhook_tenant_txn_uq'),
  'and the once-only index is per school');

-- ══ 2. Biometric devices (HR-21) ═══════════════════════════════════════════════════════════════
-- A serial number was unique across every school: the second school to register a common serial
-- was refused, and the refusal told it that some other school owns such a device.
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'ua', 'tenant_id', :'ta', 'app_role', 'owner', 'campus_ids', json_build_array(:'ca'))::text, true);
select device_id as dev_a, api_key as key_a from public.register_biometric_device(:'ca'::uuid, 'ZK-SHARED-0001', 'Gate A') \gset
select throws_ok(format($$ select * from public.register_biometric_device(%L, 'ZK-SHARED-0001', 'Gate A again') $$, :'ca'), 'DEVICE_SERIAL_TAKEN',
  'one school still cannot register the same serial twice');
select set_config('request.jwt.claims', json_build_object('sub', :'ub', 'tenant_id', :'tb', 'app_role', 'owner', 'campus_ids', json_build_array(:'cb'))::text, true);
select lives_ok(format($$ select * from public.register_biometric_device(%L, 'ZK-SHARED-0001', 'Gate B') $$, :'cb'),
  'HR-21: a second school registers a device with the same serial');
reset role;
select is((select count(*)::int from public.biometric_device where device_serial = 'ZK-SHARED-0001'), 2, 'both devices exist');
select is((select count(distinct api_key_hash)::int from public.biometric_device where device_serial = 'ZK-SHARED-0001'), 2,
  'each with a key of its own, which is how the webhook tells them apart');
select is((select count(*)::int from pg_constraint where conname = 'uq_biometric_device_serial'), 0, 'the all-schools rule is gone');

-- ══ 3. Delivery receipts (API-12) ══════════════════════════════════════════════════════════════

-- 3a. A school's own receipt key.
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'ua', 'tenant_id', :'ta', 'app_role', 'owner', 'campus_ids', json_build_array(:'ca'))::text, true);
select throws_ok($$ select public.rotate_sms_receipt_key() $$, 'GATEWAY_NOT_SAVED', 'a receipt key needs a saved SMS gateway');
select public.save_sms_gateway('SEENA', '{"url":"https://sms.example.pk/send","method":"GET","keyParam":"k","senderParam":"s","toParam":"t","textParam":"m"}'::jsonb, 'gateway-api-key-a');
select is(public.sms_receipt_key_status(), null::timestamptz, 'before a key is made the settings page is told there is none');
select public.rotate_sms_receipt_key() as rk1 \gset
select ok(:'rk1' ~ '^[0-9a-f]{64}$', 'API-12: the owner makes a receipt key: 64 random hex characters, shown once');
select isnt(public.sms_receipt_key_status(), null::timestamptz, 'the settings page is told a key exists');
select set_config('request.jwt.claims', json_build_object('sub', :'ua', 'tenant_id', :'ta', 'app_role', 'principal', 'campus_ids', json_build_array(:'ca'))::text, true);
select throws_ok($$ select public.rotate_sms_receipt_key() $$, 'FORBIDDEN', 'API-12: a principal cannot make or replace the key');
select is(public.sms_receipt_key_status(), null::timestamptz, 'and is told nothing about it');
select throws_ok(format($$ select public.sms_receipt_key_for(%L) $$, :'ta'), '42501', null, 'API-12: no signed-in user can read the key back');
reset role;
set local role anon;
select throws_ok(format($$ select public.sms_receipt_key_for(%L) $$, :'ta'), '42501', null, 'nor can a signed-out caller');
select throws_ok($$ select public.rotate_sms_receipt_key() $$, '42501', null, 'and a signed-out caller cannot make one');
reset role;
select is(public.sms_receipt_key_for(:'ta'::uuid), :'rk1', 'the webhook reads the school''s key');
select is(public.sms_receipt_key_for(:'tb'::uuid), null::text, 'API-12: a school that made no key has none: its receipts cannot be signed by anyone');
select ok(not exists (select 1 from public.comm_provider_credential c where c.tenant_id = :'ta' and c::text like '%' || :'rk1' || '%'), 'the key is in the vault, not in the settings row');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'ua', 'tenant_id', :'ta', 'app_role', 'owner', 'campus_ids', json_build_array(:'ca'))::text, true);
select public.rotate_sms_receipt_key() as rk2 \gset
reset role;
select isnt(:'rk2'::text, :'rk1'::text, 'replacing the key gives a new one');
select is(public.sms_receipt_key_for(:'ta'::uuid), :'rk2', 'API-12: and the old one stops working at once');
update public.comm_provider_credential set is_active = false where tenant_id = :'ta';
select is(public.sms_receipt_key_for(:'ta'::uuid), null::text, 'a gateway that is switched off has no working receipt key');
update public.comm_provider_credential set is_active = true where tenant_id = :'ta';

-- 3b. A receipt reaches the school whose key signed it and no other. Both schools sent a message
-- that their SMS companies happened to give the same reference.
insert into public.message_batch (id, tenant_id, campus_id, title, channel) values
  ('aaaaaaaa-0000-4000-8000-000000000001', :'ta', :'ca', 'Notice A', 'sms'), ('bbbbbbbb-0000-4000-8000-000000000001', :'tb', :'cb', 'Notice B', 'sms');
insert into public.message (id, tenant_id, campus_id, batch_id, recipient_phone, channel, body, status) values
  ('aaaaaaaa-0000-4000-8000-000000000002', :'ta', :'ca', 'aaaaaaaa-0000-4000-8000-000000000001', '+923001110001', 'sms', 'Hello A', 'sending'),
  ('bbbbbbbb-0000-4000-8000-000000000002', :'tb', :'cb', 'bbbbbbbb-0000-4000-8000-000000000001', '+923001110002', 'sms', 'Hello B', 'sending'),
  ('bbbbbbbb-0000-4000-8000-000000000003', :'tb', :'cb', 'bbbbbbbb-0000-4000-8000-000000000001', '+923001110003', 'sms', 'Hello B again', 'sending');
insert into public.message_attempt (id, message_id, attempt_number, provider_ref, status, dispatched_at, channel) values
  ('aaaaaaaa-0000-4000-8000-000000000004', 'aaaaaaaa-0000-4000-8000-000000000002', 1, 'REF-SHARED-77', 'submitted', now() - interval '10 minutes', 'sms'),
  ('bbbbbbbb-0000-4000-8000-000000000004', 'bbbbbbbb-0000-4000-8000-000000000002', 1, 'REF-SHARED-77', 'submitted', now() - interval '5 minutes', 'sms'),
  ('bbbbbbbb-0000-4000-8000-000000000005', 'bbbbbbbb-0000-4000-8000-000000000003', 1, 'REF-ONLY-B-88', 'submitted', now() - interval '5 minutes', 'sms');

-- The webhook calls with the server's own key: no school in its session.
select set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
set local role service_role;
select public.apply_receipt('http_sms', '{"message_id":"REF-SHARED-77","status":"failed"}'::jsonb, :'ta'::uuid) as ra \gset
reset role;
select is(:'ra'::jsonb ->> 'action', 'advanced', 'a receipt signed for school A moves school A''s message');
select is((select status::text from public.message_attempt where id = 'aaaaaaaa-0000-4000-8000-000000000004'), 'failed', 'school A''s message is marked failed');
select is((select status::text from public.message_attempt where id = 'bbbbbbbb-0000-4000-8000-000000000004'), 'submitted',
  'API-12: school B''s message under the same reference is untouched (it was the newer one, and used to be the one that moved)');

set local role service_role;
select public.apply_receipt('http_sms', '{"message_id":"REF-ONLY-B-88","status":"failed"}'::jsonb, :'ta'::uuid) as rb \gset
reset role;
select is(:'rb'::jsonb ->> 'action', 'dead_letter', 'API-12: school A''s key cannot report on a message only school B sent: the receipt matches nothing');
select is((select status::text from public.message_attempt where id = 'bbbbbbbb-0000-4000-8000-000000000005'), 'submitted', 'school B''s message is untouched');
select is((select count(*)::int from public.dead_letter_receipt where provider_ref = 'REF-ONLY-B-88' and tenant_id = :'ta'), 1, 'the stray receipt is filed under the school whose key sent it');
select is((select count(*)::int from public.dead_letter_receipt where tenant_id = :'tb'), 0, 'and school B sees nothing of it');

-- The names and codes SMS companies really use are understood.
set local role service_role;
select public.apply_receipt('http_sms', '{"msgid":"REF-SHARED-77","status":"DELIVRD"}'::jsonb, :'tb'::uuid) as rs \gset
reset role;
select is(:'rs'::jsonb ->> 'action', 'advanced', 'a receipt that calls the reference "msgid" and the state "DELIVRD" is understood');
select is((select status::text from public.message_attempt where id = 'bbbbbbbb-0000-4000-8000-000000000004'), 'delivered', 'and school B''s message is marked delivered by school B''s own receipt');

-- 3c. A receipt signed with the platform's key names no school. One that matches nothing used to
-- be filed under "the first active school", showing that school a receipt that was never its own.
select count(*)::int as dead_before from public.dead_letter_receipt \gset
set local role service_role;
select public.apply_receipt('sms_aggregator', '{"provider_ref":"REF-MATCHES-NOTHING-99","status":"delivered","to":"+923009990000"}'::jsonb) as rc \gset
select public.apply_receipt('sms_aggregator', '{"provider_ref":"REF-ONLY-B-88","status":"delivered"}'::jsonb) as rd \gset
reset role;
select is(:'rc'::jsonb ->> 'action', 'unmatched', 'API-12: a platform receipt that matches no message is answered and dropped');
select is((select count(*)::int from public.dead_letter_receipt), :'dead_before'::int, 'it is filed under no school at all');
select is(:'rd'::jsonb ->> 'action', 'advanced', 'a platform receipt that does match still moves its message');

select * from finish();
rollback;
