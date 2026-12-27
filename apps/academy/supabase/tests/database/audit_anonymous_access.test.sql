-- pgTAP tests for audit step 0.3 (ACADEMY_AUDIT.md: SEC-07, PORTAL-03, SEC-12, SEC-09, SEC-16).
--
-- Each test performs the attack the audit reproduced and expects it to be refused, then checks
-- that the family, the student and the school's own staff can still do their ordinary work.
begin;
select plan(65);

-- The "simulate" tools on the messaging screens work on a test server only (audit step 2.23:
-- app.assert_provider_or_test_tools, switched with public.set_test_tools). These tests are about
-- which school a signed-in caller can reach, so they run with the switch on; the switch itself is
-- tested in audit_security_guard.test.sql.
select public.set_test_tools(true);

-- ── fixtures, as the database owner ──────────────────────────────────────────
select public.provision_tenant('test-audit03-a', 'Audit Three A', 'owner@audit03-a.test');
select public.provision_tenant('test-audit03-b', 'Audit Three B', 'owner@audit03-b.test');
select id as tenant_a from public.tenant where slug = 'test-audit03-a' \gset
select id as tenant_b from public.tenant where slug = 'test-audit03-b' \gset
select id as campus_a from public.campus where tenant_id = :'tenant_a' limit 1 \gset
select id as campus_b from public.campus where tenant_id = :'tenant_b' limit 1 \gset

select gen_random_uuid() as owner_a \gset
select gen_random_uuid() as owner_b \gset
select gen_random_uuid() as desk_a \gset
select gen_random_uuid() as parent_a_user \gset
select gen_random_uuid() as parent_a2_user \gset
select gen_random_uuid() as student_user \gset
select gen_random_uuid() as stranger \gset
select gen_random_uuid() as guardian_a \gset
select gen_random_uuid() as guardian_a2 \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role) values
  (:'owner_a', 'head@audit03-a.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'owner_b', 'head@audit03-b.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'desk_a', 'desk@audit03-a.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'parent_a_user', 'parent1@audit03-a.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'parent_a2_user', 'parent2@audit03-a.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'student_user', 'student1@audit03-a.test', extensions.crypt('SchoolGiven1', extensions.gen_salt('bf')), now(), 'authenticated', 'authenticated'),
  (:'stranger', 'stranger@nowhere.test', 'x', now(), 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_a', :'tenant_a', 'owner', 'Head A'),
  (:'owner_b', :'tenant_b', 'owner', 'Head B'),
  (:'desk_a', :'tenant_a', 'receptionist', 'Front Desk A'),
  (:'parent_a_user', :'tenant_a', 'parent', 'Parent One'),
  (:'parent_a2_user', :'tenant_a', 'parent', 'Parent Two');
insert into public.guardian (id, tenant_id, auth_user_id, name_en, phone_e164) values
  (:'guardian_a', :'tenant_a', :'parent_a_user', 'Parent One', '+923005553001'),
  (:'guardian_a2', :'tenant_a', :'parent_a2_user', 'Parent Two', '+923005553002');

select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_a', 'app_role', 'owner',
  'campus_ids', json_build_array(:'campus_a'), 'sub', :'owner_a')::text, true);
select public.create_student(:'campus_a'::uuid, 'Child One', '2012-01-01'::date, 'male') as student_a \gset
select set_config('request.jwt.claims', '', true);
insert into public.student_guardian (tenant_id, student_id, guardian_id, relationship, is_primary, receives_billing)
values (:'tenant_a', :'student_a', :'guardian_a', 'father', true, true);

-- the student's own login, still on the school-issued first password
insert into public.student_portal_account (tenant_id, campus_id, student_id, user_id, must_change_password, initial_password)
values (:'tenant_a', :'campus_a', :'student_a', :'student_user', true, 'SchoolGiven1');

-- a complaint opened by Parent One about their child
insert into public.support_ticket (tenant_id, campus_id, ticket_no, category, status, subject, description,
  student_id, creator_user_id, sla_hours, sla_due_at)
values (:'tenant_a', :'campus_a', 'AUD-2026-000001', 'transport', 'open', 'Van is late', 'The van is late every morning',
  :'student_a', :'parent_a_user', 48, clock_timestamp() + interval '48 hours')
returning id as ticket_a \gset

-- one class offered at the campus
insert into public.campus_class_level (tenant_id, campus_id, class_level_id)
select :'tenant_a', :'campus_a', cl.id from public.class_level cl order by cl.id limit 1;

-- ── grants: none of this can be done signed out ──────────────────────────────
select ok(not has_function_privilege('anon', 'public.generate_guardian_ics_token(uuid)'::regprocedure, 'execute'), 'SEC-07: a calendar link cannot be created signed out');
select ok(not has_function_privilege('anon', 'public.revoke_guardian_ics_token(text)'::regprocedure, 'execute'), 'SEC-07: nor revoked signed out');
select ok(not has_function_privilege('authenticated', 'public.get_guardian_ics_events(text)'::regprocedure, 'execute'), 'SEC-07: the feed is read by the feed page only');
select ok(not has_table_privilege('anon', 'public.guardian_ics_token', 'select'), 'SEC-07: the link table is closed to signed-out callers');
select ok(not has_table_privilege('authenticated', 'public.guardian_ics_token', 'insert'), 'SEC-07: and nobody writes it directly');
select ok(not has_function_privilege('anon', 'public.add_ticket_message(uuid, text, boolean)'::regprocedure, 'execute'), 'PORTAL-03: a complaint cannot be replied to signed out');
select ok(not has_function_privilege('anon', 'public.resolve_ticket(uuid, text)'::regprocedure, 'execute'), 'PORTAL-03: nor resolved');
select ok(not has_function_privilege('anon', 'public.reopen_ticket(uuid, text)'::regprocedure, 'execute'), 'PORTAL-03: nor reopened');
select ok(not has_function_privilege('anon', 'public.change_student_password(text, text)'::regprocedure, 'execute'), 'SEC-12: the student password change cannot be run signed out');
select ok(not has_table_privilege('anon', 'public.inbound_sms', 'insert'), 'SEC-09: an inbound SMS cannot be inserted signed out');
select is(
  (select count(*)::int from pg_policy p
    where p.polrelid = 'public.inbound_sms'::regclass and p.polcmd in ('a', '*')
      and 'anon'::regrole = any (p.polroles)),
  0,
  'SEC-09: no inbound SMS policy lets the signed-out role write'
);
select is(
  (select count(*)::int from pg_policy p
    where p.polrelid in ('public.campus_class_level'::regclass, 'public.staff_department'::regclass)
      and p.polname = 'portal_roles_blocked' and not p.polpermissive),
  2,
  'SEC-16: campus_class_level and staff_department refuse the parent and student roles'
);

-- ── a signed-in account that belongs to no school ────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'stranger')::text, true);
select throws_ok(format($$ select public.generate_guardian_ics_token(%L) $$, :'guardian_a'), '42501', null, 'SEC-07: a stranger cannot create a calendar link for a parent');
select throws_ok(format($$ select public.add_ticket_message(%L, 'hello') $$, :'ticket_a'), 'P0002', null, 'PORTAL-03: a stranger cannot reply to a complaint');
select throws_ok(format($$ select public.resolve_ticket(%L, 'done') $$, :'ticket_a'), 'P0002', null, 'PORTAL-03: nor resolve it');
select throws_ok($$ select public.change_student_password('LongEnoughPw1!') $$, '42501', null, 'SEC-12: nor use the student password change');
select throws_ok(format($$ insert into public.inbound_sms (tenant_id, from_phone, to_mask, body) values (%L, '+923005553001', 'SEENA', 'STOP') $$, :'tenant_a'), '42501', null, 'SEC-09: nor forge an inbound STOP for a parent');
reset role;

-- ── the owner of another school ──────────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_b', 'app_role', 'owner',
  'campus_ids', json_build_array(:'campus_b'), 'sub', :'owner_b')::text, true);
select throws_ok(format($$ select public.generate_guardian_ics_token(%L) $$, :'guardian_a'), '42501', null, 'SEC-07: another school''s owner cannot create a calendar link for this school''s parent');
select throws_ok(format($$ select public.add_ticket_message(%L, 'hello from B') $$, :'ticket_a'), 'P0002', null, 'PORTAL-03: another school''s owner cannot reply to this school''s complaint');
select throws_ok(format($$ select public.add_ticket_message(%L, 'note from B', true) $$, :'ticket_a'), 'P0002', null, 'PORTAL-03: nor leave an internal note on it');
select throws_ok(format($$ select public.resolve_ticket(%L, 'closed by B') $$, :'ticket_a'), 'P0002', null, 'PORTAL-03: nor resolve it');
select throws_ok(format($$ insert into public.inbound_sms (tenant_id, from_phone, to_mask, body) values (%L, '+923005553001', 'SEENA', 'STOP') $$, :'tenant_a'), '42501', null, 'SEC-09: nor forge an inbound STOP in this school');
reset role;

-- ── a parent of the same school with no link to the child or the complaint ───
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a', 'app_role', 'parent',
  'campus_ids', json_build_array(:'campus_a'), 'sub', :'parent_a2_user')::text, true);
select throws_ok(format($$ select public.generate_guardian_ics_token(%L) $$, :'guardian_a'), '42501', null, 'SEC-07: a parent cannot create a calendar link for another parent');
select throws_ok(format($$ select public.add_ticket_message(%L, 'me too') $$, :'ticket_a'), 'P0002', null, 'PORTAL-03: a parent cannot reply to another family''s complaint');
select throws_ok(format($$ select public.resolve_ticket(%L, null) $$, :'ticket_a'), 'P0002', null, 'PORTAL-03: nor resolve it');
select is((select count(*)::int from public.campus_class_level), 0, 'SEC-16: a parent reads no campus_class_level rows');
reset role;

-- ── the family that opened the complaint ─────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a', 'app_role', 'parent',
  'campus_ids', json_build_array(:'campus_a'), 'sub', :'parent_a_user')::text, true);
select lives_ok(format($$ select public.add_ticket_message(%L, 'It was late again today') $$, :'ticket_a'), 'PORTAL-03: the parent who opened a complaint can add to it');
select throws_ok(format($$ select public.add_ticket_message(%L, 'secret', true) $$, :'ticket_a'), '42501', null, 'PORTAL-03: but cannot write an internal note');
select throws_ok(format($$ select public.resolve_ticket(%L, 'never mind') $$, :'ticket_a'), '42501', null, 'PORTAL-03: and cannot mark it resolved (that is the school''s decision)');
select throws_ok(format($$ select public.add_ticket_message(%L, '   ') $$, :'ticket_a'), '23514', null, 'PORTAL-03: an empty message is refused');

-- the parent's own calendar link
select public.generate_guardian_ics_token() as feed_token \gset
select ok(:'feed_token' ~ '^[0-9a-f]{48}$', 'SEC-07: a parent can create their own calendar link');
select throws_ok(format($$ select * from public.get_guardian_ics_events(%L) $$, :'feed_token'), '42501', null, 'SEC-07: the feed function itself is not open to signed-in users');
select throws_ok(format($$ insert into public.guardian_ics_token (tenant_id, guardian_id, token_hash) values (%L, %L, 'made-up') $$, :'tenant_a', :'guardian_a'), '42501', null, 'SEC-07: a link row cannot be written directly');
reset role;
select set_config('request.jwt.claims', '', true);

select is((select status::text from public.support_ticket where id = :'ticket_a'), 'open', 'PORTAL-03: a message from the parent does not move the complaint to "in progress"');
select is((select first_staff_reply_at from public.support_ticket where id = :'ticket_a'), null, 'PORTAL-03: and does not stop the school''s first-reply clock');
select is((select count(*)::int from public.ticket_message where ticket_id = :'ticket_a'), 1, 'PORTAL-03: only the parent''s own message was stored');

select is((select count(*)::int from public.guardian_ics_token where token_hash = :'feed_token'), 0, 'SEC-07: the link is not stored as plain text');
select is((select count(*)::int from public.guardian_ics_token where guardian_id = :'guardian_a'
            and token_hash = encode(sha256(convert_to(:'feed_token', 'UTF8')), 'hex')), 1, 'SEC-07: only its SHA-256 is stored');
select ok((select expires_at > clock_timestamp() + interval '11 months' and expires_at < clock_timestamp() + interval '13 months'
             from public.guardian_ics_token where guardian_id = :'guardian_a'), 'SEC-07: a new link lasts one year');
select lives_ok(format($$ select * from public.get_guardian_ics_events(%L) $$, :'feed_token'), 'SEC-07: the feed page (service key) can read the feed with the link');
select throws_ok($$ select * from public.get_guardian_ics_events('not-a-real-token') $$, '42501', null, 'SEC-07: a made-up link is refused');

-- another parent cannot revoke it; its owner can
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a', 'app_role', 'parent',
  'campus_ids', json_build_array(:'campus_a'), 'sub', :'parent_a2_user')::text, true);
select throws_ok(format($$ select public.revoke_guardian_ics_token(%L) $$, :'feed_token'), '42501', null, 'SEC-07: a parent cannot revoke another parent''s link');
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a', 'app_role', 'parent',
  'campus_ids', json_build_array(:'campus_a'), 'sub', :'parent_a_user')::text, true);
select is(public.revoke_guardian_ics_token(:'feed_token'), true, 'SEC-07: its owner can');
reset role;
select set_config('request.jwt.claims', '', true);
select throws_ok(format($$ select * from public.get_guardian_ics_events(%L) $$, :'feed_token'), '42501', null, 'SEC-07: a revoked link is refused');

-- ── the school's own staff ───────────────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a', 'app_role', 'receptionist',
  'campus_ids', json_build_array(:'campus_a'), 'sub', :'desk_a')::text, true);
select lives_ok(format($$ select public.add_ticket_message(%L, 'Checking with transport', true) $$, :'ticket_a'), 'PORTAL-03: staff of the campus can write an internal note');
select is((select status::text from public.support_ticket where id = :'ticket_a'), 'open', 'PORTAL-03: an internal note does not count as a reply');
select lives_ok(format($$ select public.add_ticket_message(%L, 'We have spoken to the driver') $$, :'ticket_a'), 'PORTAL-03: and can reply to the family');
select is((select status::text from public.support_ticket where id = :'ticket_a'), 'in_progress', 'PORTAL-03: the first staff reply moves the complaint to "in progress"');
select ok((select first_staff_reply_at is not null from public.support_ticket where id = :'ticket_a'), 'PORTAL-03: and stops the first-reply clock');
select is(public.resolve_ticket(:'ticket_a', 'Driver changed'), true, 'PORTAL-03: staff can resolve it');
select throws_ok(format($$ insert into public.inbound_sms (tenant_id, from_phone, to_mask, body) values (%L, '+923005553001', 'SEENA', 'STOP') $$, :'tenant_a'), '42501', null, 'SEC-09: a front-desk login cannot record an inbound SMS');
select throws_ok($$ select public.change_student_password('LongEnoughPw1!') $$, '42501', null, 'SEC-12: a staff login cannot use the student password change on itself');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a', 'app_role', 'parent',
  'campus_ids', json_build_array(:'campus_a'), 'sub', :'parent_a_user')::text, true);
select is(public.reopen_ticket(:'ticket_a', 'Late again this morning'), true, 'PORTAL-03: the family can reopen a resolved complaint within 7 days');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a', 'app_role', 'owner',
  'campus_ids', json_build_array(:'campus_a'), 'sub', :'owner_a')::text, true);
select lives_ok(format($$ select public.generate_guardian_ics_token(%L) $$, :'guardian_a2'), 'SEC-07: the school''s leadership can create a link for one of its own parents');
select lives_ok(format($$ insert into public.inbound_sms (tenant_id, from_phone, to_mask, body) values (%L, '+923005553002', 'SEENA', 'STOP') $$, :'tenant_a'), 'SEC-09: the opt-outs screen can still simulate a reply for its own school');
select throws_ok(format($$ insert into public.inbound_sms (tenant_id, from_phone, to_mask, body) values (%L, '+923005553009', 'SEENA', 'STOP') $$, :'tenant_b'), '42501', null, 'SEC-09: but not for another school');
select is((select count(*)::int from public.campus_class_level where campus_id = :'campus_a'), 1, 'SEC-16: staff still read campus_class_level');
reset role;
select set_config('request.jwt.claims', '', true);

select is((select count(*)::int from public.comm_opt_out where tenant_id = :'tenant_a' and recipient_phone = '+923005553001'), 0, 'SEC-09: none of the forged STOP messages opted the parent out');
select is((select count(*)::int from public.comm_opt_out where tenant_id = :'tenant_a' and recipient_phone = '+923005553002'), 1, 'SEC-09: the school''s own simulated reply did');

-- ── the student's own password ───────────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'tenant_id', :'tenant_a', 'app_role', 'student',
  'campus_ids', json_build_array(:'campus_a'), 'sub', :'student_user')::text, true);
select throws_ok($$ select public.change_student_password('abcdef') $$, '23514', null, 'SEC-12: a 6-character password is refused');
select throws_ok($$ select public.change_student_password('SchoolGiven1') $$, '23514', null, 'SEC-12: the school-issued password cannot be kept as the new one');
select is(public.change_student_password('MyOwnSecret22'), true, 'SEC-12: a student replaces the school-issued password without typing it again');
select throws_ok($$ select public.change_student_password('AnotherSecret33') $$, '28P01', null, 'SEC-12: after that, a change needs the current password');
select throws_ok($$ select public.change_student_password('AnotherSecret33', 'WrongGuess000') $$, '28P01', null, 'SEC-12: and a wrong current password is refused');
select is(public.change_student_password('AnotherSecret33', 'MyOwnSecret22'), true, 'SEC-12: the right current password allows the change');
reset role;
select set_config('request.jwt.claims', '', true);

select * from finish();
rollback;
