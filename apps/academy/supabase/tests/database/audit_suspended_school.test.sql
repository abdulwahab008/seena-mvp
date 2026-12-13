-- pgTAP tests for audit step 3.30 (HR-17): a school that is suspended is left alone by the
-- background jobs and refused by the device endpoints, and the days it was suspended are not
-- charged as library fines when it comes back.
begin;
select plan(40);

select public.provision_tenant('test-susp-a', 'Suspended School', 'owner@susp-a.test');
select public.provision_tenant('test-susp-b', 'Active School', 'owner@susp-b.test');
select id as a_tenant from public.tenant where slug = 'test-susp-a' \gset
select id as b_tenant from public.tenant where slug = 'test-susp-b' \gset
select id as a_campus from public.campus where tenant_id = :'a_tenant' \gset
select id as b_campus from public.campus where tenant_id = :'b_tenant' \gset

select gen_random_uuid() as platform_uid \gset
select gen_random_uuid() as a_hr \gset
select gen_random_uuid() as a_tm \gset
select gen_random_uuid() as a_owner \gset
select gen_random_uuid() as b_owner \gset
insert into auth.users (id, email, aud, role, encrypted_password) values
  (:'platform_uid', 'platform@susp.test', 'authenticated', 'authenticated', 'x'), (:'a_hr', 'hr@susp-a.test', 'authenticated', 'authenticated', 'x'),
  (:'a_tm', 'tm@susp-a.test', 'authenticated', 'authenticated', 'x'), (:'a_owner', 'o@susp-a.test', 'authenticated', 'authenticated', 'x'),
  (:'b_owner', 'o@susp-b.test', 'authenticated', 'authenticated', 'x');
insert into public.platform_admin (user_id) values (:'platform_uid');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'a_hr', :'a_tenant', 'hr_manager', 'HR A'), (:'a_tm', :'a_tenant', 'transport_manager', 'Transport A'),
  (:'a_owner', :'a_tenant', 'owner', 'Owner A'), (:'b_owner', :'b_tenant', 'owner', 'Owner B');
select json_build_object('sub', :'platform_uid', 'role', 'authenticated')::text as platform_claims \gset

-- ── while both schools are active ─────────────────────────────────────────
-- a biometric device and a GPS key for school A
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'a_hr', 'tenant_id', :'a_tenant', 'app_role', 'hr_manager', 'campus_ids', json_build_array(:'a_campus'))::text, true);
select device_id as a_dev from public.register_biometric_device(:'a_campus'::uuid, 'SUSP-0001', 'Gate') \gset
select set_config('request.jwt.claims', json_build_object('sub', :'a_tm', 'tenant_id', :'a_tenant', 'app_role', 'transport_manager', 'campus_ids', json_build_array(:'a_campus'))::text, true);
select public.create_gps_credential('Tracker') as a_gps_key \gset
reset role;
insert into public.tenant_feature_override (tenant_id, feature_code, enabled) values (:'a_tenant', 'transport_gps', true);

-- one message waiting in each school's outbox
insert into public.message (tenant_id, campus_id, recipient_phone, channel, body, idempotency_key)
values (:'a_tenant', :'a_campus', '+923001110001', 'sms', 'Queued before the suspension', 'susp-a-1') returning id as a_msg1 \gset
insert into public.message (tenant_id, campus_id, recipient_phone, channel, body, idempotency_key)
values (:'b_tenant', :'b_campus', '+923001110002', 'sms', 'From the active school', 'susp-b-1') returning id as b_msg1 \gset

-- a complaint past its reply deadline in each school
insert into public.support_ticket (tenant_id, campus_id, ticket_no, category, status, subject, description, creator_user_id, sla_hours, sla_due_at)
values (:'a_tenant', :'a_campus', 'SUSP-A-1', 'transport', 'open', 'Van late', 'The van is late every morning', :'a_owner', 48, clock_timestamp() - interval '2 hours') returning id as a_ticket \gset
insert into public.support_ticket (tenant_id, campus_id, ticket_no, category, status, subject, description, creator_user_id, sla_hours, sla_due_at)
values (:'b_tenant', :'b_campus', 'SUSP-B-1', 'transport', 'open', 'Van late', 'The van is late every morning', :'b_owner', 48, clock_timestamp() - interval '2 hours') returning id as b_ticket \gset

select is(app.fn_tenant_is_served(:'a_tenant'), true, 'an active school is served by the background jobs');
-- A school that is still being set up is served too: only suspended and closed schools are left alone.
update public.tenant set status = 'provisioning' where id = :'b_tenant';
select is(app.fn_tenant_is_served(:'b_tenant'), true, 'a school still being set up is served');
select is(app.fn_tenant_is_active(:'b_tenant'), false, 'though it is not yet active, which is what a purge needs');
update public.tenant set status = 'active' where id = :'b_tenant';
select is(public.verify_gps_credential(:'a_gps_key'), :'a_tenant'::uuid, 'an active school''s GPS key resolves to it');
select lives_ok(format($$ select public.ingest_biometric_punches(%L, '[]'::jsonb) $$, :'a_dev'), 'an active school''s device may send punches');
select lives_ok(format($$ select public.ingest_vehicle_pings(%L, '[]'::jsonb) $$, :'a_tenant'), 'and its tracker may send pings');

-- ── the school is suspended ───────────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', :'platform_claims', true);
select public.platform_set_tenant_status(:'a_tenant', 'suspended', 'Unpaid invoice');
reset role;

select is(app.fn_tenant_is_served(:'a_tenant'), false, 'a suspended school is not served');
select is(app.fn_tenant_is_active(:'a_tenant'), false, 'and is not active');
select is((select count(*)::int from public.tenant_inactive_period where tenant_id = :'a_tenant' and to_at is null), 1, 'HR-17: the start of the suspension is recorded');
select is(app.fn_tenant_inactive_on(:'a_tenant', app.fn_karachi_today()), true, 'today counts as a day the school was not served');
select is(app.fn_tenant_inactive_on(:'b_tenant', app.fn_karachi_today()), false, 'for the other school it does not');
select is((select status::text || '/' || (metadata ->> 'skip_reason') from public.message where id = :'a_msg1'), 'cancelled/school_not_active', 'HR-17: what was waiting in its outbox is cancelled, with the reason');
select is((select status::text from public.message where id = :'b_msg1'), 'queued', 'the other school''s message is untouched');

-- messages: a job that still queues something for the suspended school gets nothing sent
insert into public.message (tenant_id, campus_id, recipient_phone, channel, body, idempotency_key)
values (:'a_tenant', :'a_campus', '+923001110003', 'sms', 'Queued during the suspension', 'susp-a-2') returning id as a_msg2 \gset
select set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
set local role service_role;
select is((select string_agg(body, ', ' order by body) from public.claim_message_batch(gen_random_uuid(), 50)), 'From the active school', 'HR-17: the worker is handed the active school''s message only');
reset role;
select is((select status::text from public.message where id = :'a_msg2'), 'queued', 'the suspended school''s message was not claimed');

-- devices
select is(public.verify_gps_credential(:'a_gps_key'), null::uuid, 'HR-17: a suspended school''s GPS key opens nothing');
select throws_ok(format($$ select public.ingest_vehicle_pings(%L, '[]'::jsonb) $$, :'a_tenant'), 'TENANT_NOT_ACTIVE', 'HR-17: its pings are refused');
select throws_ok(format($$ select public.ingest_biometric_punches(%L, '[]'::jsonb) $$, :'a_dev'), 'TENANT_NOT_ACTIVE', 'HR-17: its attendance device is refused');

-- deadlines
select is(public.escalate_tickets(), 1, 'the complaint job marks one complaint late');
select is((select breached_at is null from public.support_ticket where id = :'a_ticket'), true, 'HR-17: not the suspended school''s, where nobody can sign in to answer');
select is((select breached_at is not null from public.support_ticket where id = :'b_ticket'), true, 'the active school''s is marked');

-- ── every function on the list carries the condition ──────────────────────
select is(
  (select coalesce(string_agg(want.fn, ', ' order by want.fn), '')
     from (values
       ('public.asset_depreciation_cron'), ('app.fn_post_hostel_month'), ('app.fn_post_transport_month'), ('public.accrue_library_fines'),
       ('public.claim_message_batch'), ('public.fees_reminder_escalation'), ('public.dispatch_due_digests'),
       ('public.verify_gps_credential'), ('public.ingest_vehicle_pings'), ('public.ingest_biometric_punches'),
       ('public.hostel_visitor_retention_purge'), ('public.purge_soft_deleted_records'), ('app.fn_retention_nightly'),
       ('public.initiate_contract_expiry_exits'), ('public.escalate_tickets'), ('public.flag_overdue_showcause')
     ) want(fn)
    where not exists (
      select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname || '.' || p.proname = want.fn
         and p.prosrc ~ 'fn_tenant_is_served|fn_tenant_is_active|\.status not in \(''suspended'', ''closed''\) and \w+\.deleted_at is null|\.status = ''active'' and \w+\.deleted_at is null')),
  '', 'HR-17: every charge, message, device, purge, record and deadline function checks that the school is being served');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname = 'fn_library_accrue_loan' and p.prosrc ~ 'fn_tenant_inactive_on'), 1,
  'and the fine calculation leaves out the days a school was not served');

-- the period table is for the platform team
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'a_owner', 'tenant_id', :'a_tenant', 'app_role', 'owner')::text, true);
select is((select count(*)::int from public.tenant_inactive_period), 0, 'a school owner cannot read the suspension periods');
select throws_ok(format($$ insert into public.tenant_inactive_period (tenant_id, from_at) values (%L, now()) $$, :'a_tenant'), '42501', null, 'or write one');
select set_config('request.jwt.claims', :'platform_claims', true);
select is((select count(*)::int from public.tenant_inactive_period where tenant_id = :'a_tenant'), 1, 'the platform team can read them');
reset role;

-- ── the school comes back ─────────────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', :'platform_claims', true);
select public.platform_set_tenant_status(:'a_tenant', 'active', 'Invoice paid');
reset role;
select is(app.fn_tenant_is_served(:'a_tenant'), true, 'the school is served again');
select is((select count(*)::int from public.tenant_inactive_period where tenant_id = :'a_tenant' and to_at is not null), 1, 'HR-17: the end of the suspension is recorded');
select is((select status::text || '/' || (metadata ->> 'skip_reason') from public.message where id = :'a_msg2'), 'cancelled/school_not_active',
  'HR-17: what gathered in the outbox during the suspension is not sent stale');
select is(public.verify_gps_credential(:'a_gps_key'), :'a_tenant'::uuid, 'its GPS key works again');
select lives_ok(format($$ select public.ingest_biometric_punches(%L, '[]'::jsonb) $$, :'a_dev'), 'and its attendance device');
insert into public.message (tenant_id, campus_id, recipient_phone, channel, body, idempotency_key)
values (:'a_tenant', :'a_campus', '+923001110004', 'sms', 'After coming back', 'susp-a-3');
select set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
set local role service_role;
select is((select string_agg(body, ', ' order by body) from public.claim_message_batch(gen_random_uuid(), 50)), 'After coming back', 'and a new message is sent as usual');
reset role;
select is(public.escalate_tickets(), 1, 'the complaint that waited is marked late now that it can be answered');

-- ── library fines leave the suspended days out ────────────────────────────
-- School B was suspended from 5 to 10 March 2026. A book due on 1 March is fined for
-- 2, 3, 4 March and from 11 March on, never for the days nobody could record a return.
insert into public.tenant_inactive_period (tenant_id, from_at, to_at) values (:'b_tenant', '2026-03-05 09:00+05', '2026-03-10 15:00+05');
select is(app.fn_tenant_inactive_on(:'b_tenant', '2026-03-04'::date) or app.fn_tenant_inactive_on(:'b_tenant', '2026-03-11'::date), false, 'the days either side of a suspension are ordinary days');
select is(app.fn_tenant_inactive_on(:'b_tenant', '2026-03-05'::date) and app.fn_tenant_inactive_on(:'b_tenant', '2026-03-10'::date), true, 'both end days of a suspension count as suspended');

insert into public.student (tenant_id, campus_id, gr_number, name_en, dob, gender) values (:'b_tenant', :'b_campus', 'SUSP-B1', 'Borrower', '2016-01-01', 'male') returning id as b_kid \gset
insert into public.library_title (tenant_id, title) values (:'b_tenant', 'Physics X') returning id as b_title \gset
insert into public.library_copy (tenant_id, campus_id, title_id, accession_no, barcode, status) values (:'b_tenant', :'b_campus', :'b_title', 'SUSP-ACC-1', 'SUSPBC1', 'issued') returning id as b_copy \gset
insert into public.library_loan (tenant_id, campus_id, copy_id, borrower_id, borrower_role, issued_at, due_on, policy_snapshot)
values (:'b_tenant', :'b_campus', :'b_copy', :'b_kid', 'student', '2026-02-15 10:00+05', '2026-03-01', '{"fine_per_day": 500}'::jsonb) returning id as b_loan \gset
select public.accrue_library_fines('2026-03-15'::date);
select is((select count(*)::int from public.library_fine where loan_id = :'b_loan'), 8, 'HR-17: 14 days overdue, 6 of them suspended: 8 days of fine');
select is((select count(*)::int from public.library_fine where loan_id = :'b_loan' and accrual_date between '2026-03-05' and '2026-03-10'), 0, 'HR-17: none of them for a suspended day');
select is((select sum(amount)::bigint from public.library_fine where loan_id = :'b_loan'), 4000::bigint, 'the total is 8 days at PKR 5');

-- and while a school is suspended its loans are not touched at all
insert into public.student (tenant_id, campus_id, gr_number, name_en, dob, gender) values (:'a_tenant', :'a_campus', 'SUSP-A1', 'Borrower A', '2016-01-01', 'male') returning id as a_kid \gset
insert into public.library_title (tenant_id, title) values (:'a_tenant', 'Physics X') returning id as a_title \gset
insert into public.library_copy (tenant_id, campus_id, title_id, accession_no, barcode, status) values (:'a_tenant', :'a_campus', :'a_title', 'SUSP-ACC-2', 'SUSPBC2', 'issued') returning id as a_copy \gset
insert into public.library_loan (tenant_id, campus_id, copy_id, borrower_id, borrower_role, issued_at, due_on, policy_snapshot)
values (:'a_tenant', :'a_campus', :'a_copy', :'a_kid', 'student', '2026-02-15 10:00+05', '2026-03-01', '{"fine_per_day": 500}'::jsonb) returning id as a_loan \gset
update public.tenant set status = 'suspended' where id = :'a_tenant';
select public.accrue_library_fines('2026-03-15'::date);
select is((select count(*)::int from public.library_fine where loan_id = :'a_loan'), 0, 'HR-17: the nightly fine job adds nothing for a suspended school');
update public.tenant set status = 'active' where id = :'a_tenant';
select public.accrue_library_fines('2026-03-15'::date);
select ok((select count(*) from public.library_fine where loan_id = :'a_loan') > 0, 'and picks the loan up again once the school is active');

select * from finish();
rollback;
