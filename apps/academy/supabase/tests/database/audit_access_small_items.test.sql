-- Audit step 3.34 (AUTH-11, AUTH-12, AUTH-13, API-16, PORTAL-08).
begin;
select plan(51);

select public.provision_tenant('test-small-a', 'Small Items A', 'owner@smalla.test');
select public.provision_tenant('test-small-b', 'Small Items B', 'owner@smallb.test');
select id as ta from public.tenant where slug = 'test-small-a' \gset
select id as tb from public.tenant where slug = 'test-small-b' \gset
select id as ca from public.campus where tenant_id = :'ta' \gset
select id as cb from public.campus where tenant_id = :'tb' \gset
select id as session_a from public.academic_session where tenant_id = :'ta' \gset
select id as class1_a from public.class_level where tenant_id = :'ta' and code = '1' \gset

select gen_random_uuid() as owner_a \gset
select gen_random_uuid() as hr_a \gset
select gen_random_uuid() as teacher_a \gset
select gen_random_uuid() as teacher2_a \gset
select gen_random_uuid() as owner_b \gset
select gen_random_uuid() as teacher_b \gset
insert into auth.users (id, email, aud, role, encrypted_password) values
  (:'owner_a', 'o@smalla.test', 'authenticated', 'authenticated', 'x'),
  (:'hr_a', 'hr@smalla.test', 'authenticated', 'authenticated', 'x'),
  (:'teacher_a', 't1@smalla.test', 'authenticated', 'authenticated', 'x'),
  (:'teacher2_a', 't2@smalla.test', 'authenticated', 'authenticated', 'x'),
  (:'owner_b', 'o@smallb.test', 'authenticated', 'authenticated', 'x'),
  (:'teacher_b', 't1@smallb.test', 'authenticated', 'authenticated', 'x');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_a', :'ta', 'owner', 'Owner A'), (:'hr_a', :'ta', 'hr_manager', 'HR A'),
  (:'teacher_a', :'ta', 'subject_teacher', 'Teacher One'), (:'teacher2_a', :'ta', 'subject_teacher', 'Teacher Two'),
  (:'owner_b', :'tb', 'owner', 'Owner B'), (:'teacher_b', :'tb', 'subject_teacher', 'Teacher B');

-- ═══ AUTH-11: a census file path must be this run's own ═════════════════════
insert into public.census_return_run (tenant_id, campus_id, framework, census_date, status)
values (:'ta', :'ca', 'punjab_emis', '2026-03-01', 'done') returning id as run_a \gset
insert into public.census_return_run (tenant_id, campus_id, framework, census_date, status)
values (:'tb', :'cb', 'punjab_emis', '2026-03-01', 'done') returning id as run_b \gset
select repeat('a', 64) as sha \gset

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'owner_a', 'tenant_id', :'ta', 'app_role', 'owner', 'campus_ids', json_build_array(:'ca'))::text, true);

select throws_ok(
  format($$ select public.attach_census_file(%L, %L, %L) $$, :'run_a', :'tb' || '/' || :'cb' || '/punjab_emis-2026-03-01-' || :'run_b' || '.csv', :'sha'),
  '22023', 'FILE_PATH_INVALID', 'AUTH-11: a census return cannot be pointed at another school''s file');
select throws_ok(
  format($$ select public.attach_census_file(%L, %L, %L) $$, :'run_a', :'ta' || '/' || :'ca' || '/../../' || :'tb' || '/x-' || :'run_a' || '.csv', :'sha'),
  '22023', 'FILE_PATH_INVALID', 'a path that climbs out of the folder is refused');
select throws_ok(
  format($$ select public.attach_census_file(%L, %L, %L) $$, :'run_a', :'ta' || '/' || :'ca' || '/punjab_emis-2026-03-01-' || :'run_b' || '.csv', :'sha'),
  '22023', 'FILE_PATH_INVALID', 'a path named after another run is refused');
select throws_ok(
  format($$ select public.attach_census_file(%L, %L, %L) $$, :'run_a', :'ta' || '/templates/punjab_emis.xlsx', :'sha'),
  '22023', 'FILE_PATH_INVALID', 'the school''s own template folder is not a return either');
select lives_ok(
  format($$ select public.attach_census_file(%L, %L, %L) $$, :'run_a', :'ta' || '/' || :'ca' || '/punjab_emis-2026-03-01-' || :'run_a' || '.csv', :'sha'),
  'the path the app writes is accepted');
select throws_ok(
  format($$ select public.attach_census_file(%L, %L, %L) $$, :'run_b', :'tb' || '/' || :'cb' || '/punjab_emis-2026-03-01-' || :'run_b' || '.csv', :'sha'),
  'P0002', 'CENSUS_RUN_NOT_FOUND', 'and another school''s run is still not found');
reset role;
select is((select file_path from public.census_return_run where id = :'run_a'), :'ta' || '/' || :'ca' || '/punjab_emis-2026-03-01-' || :'run_a' || '.csv', 'the accepted path is stored');
select is((select file_path from public.census_return_run where id = :'run_b'), null, 'the other school''s run is untouched');

-- ═══ AUTH-12 and staff document paths ═══════════════════════════════════════
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'teacher_a', 'tenant_id', :'ta', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'ca'))::text, true);

select is(public.staff_document_folder(:'teacher_a'::uuid), :'teacher_a', 'AUTH-12: a teacher may file a document for themselves');
select throws_ok(format($$ select public.staff_document_folder(%L) $$, :'teacher2_a'), '42501', 'FORBIDDEN', 'but not for a colleague: refused before any file is written');
select throws_ok(format($$ select public.staff_document_folder(%L, true) $$, :'teacher_a'), '42501', 'FORBIDDEN', 'and not a compliance document, even their own');
select throws_ok(format($$ select public.staff_document_folder(%L) $$, :'teacher_b'), 'P0002', 'STAFF_NOT_FOUND', 'a member of another school is not found');

select throws_ok(
  format($$ select public.add_staff_document(%L, 'My degree', %L) $$, :'teacher_a', :'teacher2_a' || '/' || gen_random_uuid() || '.pdf'),
  '22023', 'FILE_PATH_INVALID', 'a teacher cannot register a colleague''s scan as their own document');
select throws_ok(
  format($$ select public.add_staff_document(%L, 'My degree', %L) $$, :'teacher_a', :'teacher_a' || '/../' || :'teacher2_a' || '/x.pdf'),
  '22023', 'FILE_PATH_INVALID', 'nor climb out of their folder');
select throws_ok(
  format($$ select public.add_staff_document(%L, 'My degree', %L) $$, :'teacher_a', :'teacher_a' || '/sub/x.pdf'),
  '22023', 'FILE_PATH_INVALID', 'nor use a deeper folder');
select lives_ok(
  format($$ select public.add_staff_document(%L, 'My degree', %L) $$, :'teacher_a', :'teacher_a' || '/' || gen_random_uuid() || '.pdf'),
  'a scan in their own folder is accepted');
select lives_ok(format($$ select public.add_staff_document(%L, 'No scan') $$, :'teacher_a'), 'and so is a document with no scan');

select set_config('request.jwt.claims', json_build_object('sub', :'hr_a', 'tenant_id', :'ta', 'app_role', 'hr_manager', 'campus_ids', json_build_array(:'ca'))::text, true);
select is(public.staff_document_folder(:'teacher2_a'::uuid, true), :'teacher2_a', 'HR may file a compliance document for any member of staff');
select throws_ok(
  format($$ select public.add_staff_compliance_document(%L, 'police_verification', '2030-01-01', null, %L) $$, :'teacher_a', :'teacher2_a' || '/' || gen_random_uuid() || '.pdf'),
  '22023', 'FILE_PATH_INVALID', 'a compliance document''s scan must sit in the folder of the person it is filed against');
reset role;

-- ═══ API-16: one bad vehicle id is one rejected ping ════════════════════════
insert into public.tenant_feature_override (tenant_id, feature_code, enabled) values (:'ta', 'transport_gps', true);
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'owner_a', 'tenant_id', :'ta', 'app_role', 'owner', 'campus_ids', json_build_array(:'ca'))::text, true);
select public.save_transport_vehicle(:'ca'::uuid, 'SML-001', 40) as veh \gset
reset role;

select lives_ok(
  format($$ select public.ingest_vehicle_pings(%L, jsonb_build_array(
    jsonb_build_object('vehicle_id', 'not-a-uuid', 'lat', 31.5, 'lng', 74.3, 'device_ts', now() - interval '30 seconds'),
    jsonb_build_object('vehicle_id', %L, 'lat', 31.5, 'lng', 74.3, 'device_ts', now() - interval '20 seconds'),
    jsonb_build_object('reg_no', 'sml-001', 'lat', 31.6, 'lng', 74.4, 'device_ts', now() - interval '10 seconds'),
    jsonb_build_object('reg_no', 'SML-001', 'lat', 31.6, 'lng', 74.4))) $$, :'ta', :'veh'),
  'API-16: a batch with a malformed vehicle id is not thrown away');
select is((select count(*)::int from public.transport_vehicle_ping where tenant_id = :'ta'), 2, 'the two good positions in that batch are stored');
select is(
  public.ingest_vehicle_pings(:'ta'::uuid, jsonb_build_array(jsonb_build_object('vehicle_id', 'zzz', 'lat', 31.5, 'lng', 74.3, 'device_ts', now()))),
  '{"accepted": 0, "duplicates": 0, "rejected": 1}'::jsonb, 'and the bad one is counted as rejected');

-- ═══ AUTH-13: a GR number signs in to its own school ════════════════════════
select gen_random_uuid() as stu_a \gset
select gen_random_uuid() as stu_b \gset
select gen_random_uuid() as stu_a2 \gset
select gen_random_uuid() as su_a \gset
select gen_random_uuid() as su_b \gset
select gen_random_uuid() as su_a2 \gset
insert into public.student (id, tenant_id, campus_id, gr_number, name_en, dob, gender, status) values
  (:'stu_a', :'ta', :'ca', 'GR-1001', 'Same Number A', '2014-01-01', 'male', 'active'),
  (:'stu_b', :'tb', :'cb', 'GR-1001', 'Same Number B', '2014-01-01', 'male', 'active'),
  (:'stu_a2', :'ta', :'ca', '2', 'Number Two', '2014-01-01', 'female', 'active');
insert into auth.users (id, email, aud, role, encrypted_password) values
  (:'su_a', 'gr1001@smalla.students.test', 'authenticated', 'authenticated', 'x'),
  (:'su_b', 'gr1001@smallb.students.test', 'authenticated', 'authenticated', 'x'),
  (:'su_a2', 'gr2@smalla.students.test', 'authenticated', 'authenticated', 'x');
insert into public.student_portal_account (tenant_id, campus_id, student_id, user_id) values
  (:'ta', :'ca', :'stu_a', :'su_a'), (:'tb', :'cb', :'stu_b', :'su_b'), (:'ta', :'ca', :'stu_a2', :'su_a2');

select is(public.resolve_student_login_at('GR-1001'), null, 'AUTH-13: a GR number two schools share names nobody without a school code');
select is(public.resolve_student_login_at('GR-1001', 'test-small-a'), 'gr1001@smalla.students.test', 'with school A''s code it is school A''s student');
select is(public.resolve_student_login_at('gr-1001', 'TEST-SMALL-B'), 'gr1001@smallb.students.test', 'with school B''s code it is school B''s, whatever the letter case');
select is(public.resolve_student_login_at('1001', 'test-small-a'), 'gr1001@smalla.students.test', 'digits alone find GR-1001 inside the school');
select is(public.resolve_student_login_at('1001'), null, 'but not across schools when two match');
select is(public.resolve_student_login_at('ali2', 'test-small-a'), null, 'a username such as ali2 no longer lands on the student whose GR number is 2');
select is(public.resolve_student_login_at('2'), 'gr2@smalla.students.test', 'a GR number only one school uses still works on the plain sign-in page');
select is(public.resolve_student_login_at('GR-1001', 'no-such-school'), null, 'an unknown school code names nobody');
update public.tenant set status = 'suspended' where id = :'tb';
select is(public.resolve_student_login_at('GR-1001'), 'gr1001@smalla.students.test', 'a suspended school''s students are not counted');
update public.tenant set status = 'active' where id = :'tb';
select ok(
  not has_function_privilege('anon', 'public.resolve_student_login_at(text, text)', 'execute')
    and not has_function_privilege('authenticated', 'public.resolve_student_login_at(text, text)', 'execute')
    and has_function_privilege('service_role', 'public.resolve_student_login_at(text, text)', 'execute'),
  'the lookup is for the server only');

-- ═══ PORTAL-08: numbers from abroad ═════════════════════════════════════════
select is(public.normalize_phone_e164('0300-1234567'), '+923001234567', 'PORTAL-08: a Pakistani number is read as before');
select is(public.normalize_phone_e164('+971 50 123 4567'), '+971501234567', 'a number from abroad written with + is accepted');
select is(public.normalize_phone_e164('0044 7700 900123'), '+447700900123', 'and one written with 00');
select is(public.normalize_phone_e164('+92 300 123'), null, 'a short +92 number is still wrong');
select is(public.normalize_phone_e164('12345'), null, 'a number with no country code is refused');
select is(public.normalize_phone_e164('+1'), null, 'and so is one that is too short');
select is((public.issue_otp('+971501234567') ->> 'phone_e164'), '+971501234567', 'a parent abroad can ask for a sign-in code');
select throws_ok($$ select public.issue_otp('971501234567') $$, '22023', 'PHONE_INVALID', 'without the + it is not guessed at');
select public.register_otp_attempt('+971501234567', 'verify_failed') from generate_series(1, 5);
select is(public.is_otp_locked('+971 50 1234567'), true, 'five wrong codes lock a number from abroad like any other');

-- ═══ PORTAL-08: claim limits ════════════════════════════════════════════════
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'owner_a', 'tenant_id', :'ta', 'app_role', 'owner', 'campus_ids', json_build_array(:'ca'))::text, true);
select public.set_class_level_active(id, false) from public.class_level where tenant_id = :'ta' and code <> '1';
select public.create_section(:'ca'::uuid, :'session_a'::uuid, :'class1_a'::uuid, 'A', 40) as section_a \gset
select public.create_student(:'ca'::uuid, 'Claim Child One', '2015-01-01'::date, 'male') as k1 \gset
select public.enrol_student(:'section_a'::uuid, :'k1'::uuid) as ke1 \gset
select public.create_student(:'ca'::uuid, 'Claim Child Two', '2016-01-01'::date, 'female') as k2 \gset
select public.enrol_student(:'section_a'::uuid, :'k2'::uuid) as ke2 \gset
select public.fn_find_or_create_guardian(p_name_en => 'Claim Parent', p_cnic => '35202-1234567-1', p_phone_e164 => '+923001112244') as g1 \gset
select public.link_guardian(:'k1'::uuid, :'g1'::uuid, 'father'::public.guardian_relationship, true, true);
select public.link_guardian(:'k2'::uuid, :'g1'::uuid, 'father'::public.guardian_relationship, true, true);
reset role;
select gr_number as gr1 from public.student where id = :'k1' \gset
select gr_number as gr2 from public.student where id = :'k2' \gset
select gr_digits as gr2_digits from public.student where id = :'k2' \gset

-- 20 wrong tries from one network, each with a new cookie and a different made-up GR number.
do $$
declare i int;
begin
  for i in 1..20 loop
    perform public.start_guardian_claim('test-small-a', (900000 + i)::text, lpad(i::text, 6, '0'), 'cookie-thrown-away-' || lpad(i::text, 6, '0'), 'network-one-0000000001');
  end loop;
end $$;
select is(
  (public.start_guardian_claim('test-small-a', :'gr1', '345671', 'cookie-brand-new-000001', 'network-one-0000000001') ->> 'status'), 'locked',
  'PORTAL-08: 20 wrong tries from one network lock it, however many times the cookie is thrown away');
select is(
  (public.start_guardian_claim('test-small-a', :'gr1', '345671', 'cookie-brand-new-000002', 'network-two-0000000001') ->> 'status'), 'otp',
  'a family on another network is not held up');
select is(
  (select count(*)::int from public.guardian_claim_attempt where network_hash = 'network-one-0000000001'), 21,
  'every attempt is recorded with its network key');

-- A signed-in parent's own mistakes do not lock the public form for that child.
insert into public.guardian_claim_attempt (tenant_id, gr_digits, device_hash, outcome)
select :'ta', :'gr2_digits', 'uid:' || :'owner_a', 'failed' from generate_series(1, 12);
select is(app.fn_claim_gr_locked(:'ta'::uuid, :'gr2_digits'), false, 'wrong tries by a signed-in parent do not pause the public sign-up for that child');

-- Ten wrong tries from the public form do, and the office can see it.
select set_config('test.gr2', :'gr2', false);
do $$
declare i int;
begin
  for i in 1..10 loop
    perform public.start_guardian_claim('test-small-a', current_setting('test.gr2'), lpad(i::text, 6, '0'), 'cookie-stranger-' || lpad(i::text, 8, '0'), 'network-x-' || lpad(i::text, 10, '0'));
  end loop;
end $$;
select is(
  (public.start_guardian_claim('test-small-a', :'gr2', '345671', 'cookie-family-0000000001', 'network-family-000001') ->> 'status'), 'locked',
  'ten wrong tries from the public form pause that child''s sign-up there, for everyone');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'owner_a', 'tenant_id', :'ta', 'app_role', 'owner', 'campus_ids', json_build_array(:'ca'))::text, true);
select is((select count(*)::int from public.guardian_claim_paused()), 1, 'the office sees that one child''s sign-up is paused');
select is((select student_name from public.guardian_claim_paused()), 'Claim Child Two', 'with the child''s name, so it can send the family an invitation');
select set_config('request.jwt.claims', json_build_object('sub', :'teacher_a', 'tenant_id', :'ta', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'ca'))::text, true);
select is((select count(*)::int from public.guardian_claim_paused()), 0, 'a teacher is shown nothing');
select set_config('request.jwt.claims', json_build_object('sub', :'owner_b', 'tenant_id', :'tb', 'app_role', 'owner', 'campus_ids', json_build_array(:'cb'))::text, true);
select is((select count(*)::int from public.guardian_claim_paused()), 0, 'and another school''s office is shown nothing');
reset role;

-- The parent, already signed in for the first child, adds the sibling while strangers keep it paused.
select gen_random_uuid() as parent_uid \gset
insert into auth.users (id, phone, phone_confirmed_at, encrypted_password, aud, role)
values (:'parent_uid', '923001112244', now(), 'x', 'authenticated', 'authenticated');
update public.guardian set auth_user_id = :'parent_uid' where id = :'g1';
update public.student_guardian set portal_access = true where guardian_id = :'g1' and student_id = :'k1';

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'parent_uid', 'tenant_id', :'ta', 'app_role', 'parent')::text, true);
select is(
  (public.claim_additional_student(:'gr2', '345671') ->> 'status'), 'linked',
  'a signed-in parent adds the sibling even while strangers keep the public form paused for that child');
reset role;

select * from finish();
rollback;
