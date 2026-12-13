-- pgTAP tests for 20270122020000_audit_page_frame.sql (audit finding ARCH-01, second part):
-- public.app_frame() answers, in one call, everything the staff app's frame asks on every page.
-- It must return exactly what the separate reads returned, for the signed-in person only, and
-- nothing of another school.
begin;
select plan(40);

-- ── fixtures ────────────────────────────────────────────────────────────────────────────────
select public.provision_tenant('test-frame-a', 'Frame School', 'owner@frame-a.test');
select public.provision_tenant('test-frame-b', 'Other Frame School', 'owner@frame-b.test');
select id as tenant_a from public.tenant where slug = 'test-frame-a' \gset
select id as tenant_b from public.tenant where slug = 'test-frame-b' \gset
select id as campus_a, code as campus_a_code from public.campus where tenant_id = :'tenant_a' \gset
select id as campus_b from public.campus where tenant_id = :'tenant_b' \gset
update public.tenant set name_ur = 'فریم اسکول' where id = :'tenant_a';
update public.campus set name = 'Zamzama Campus' where id = :'campus_a';
-- A second campus that sorts first by code and by name, but was opened later; and one that is closed.
insert into public.campus (tenant_id, code, name, created_at) values (:'tenant_a', '00A', 'Askari Campus', now() + interval '1 hour') returning id as campus_a2 \gset
insert into public.campus (tenant_id, code, name, status, created_at) values (:'tenant_a', '00B', 'Closed Campus', 'archived', now() - interval '1 day') returning id as campus_closed \gset
select id as session_a from public.academic_session where tenant_id = :'tenant_a' \gset
select id as class1_a from public.class_level where tenant_id = :'tenant_a' and code = '1' \gset

select gen_random_uuid() as owner_a \gset
select gen_random_uuid() as teacher_a \gset
select gen_random_uuid() as support_a \gset
select gen_random_uuid() as owner_b \gset
select gen_random_uuid() as parent_user \gset
select gen_random_uuid() as student_user \gset
select gen_random_uuid() as stranger \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role)
select u, 'u' || n || '@frame.test', 'x', now(), 'authenticated', 'authenticated'
  from unnest(array[:'owner_a', :'teacher_a', :'support_a', :'owner_b', :'parent_user', :'student_user', :'stranger']::uuid[]) with ordinality as t(u, n);
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_a', :'tenant_a', 'owner', 'Owner A'),
  (:'teacher_a', :'tenant_a', 'class_teacher', 'Tahira Teacher'),
  (:'support_a', :'tenant_a', 'super_admin', 'Support Person'),
  (:'owner_b', :'tenant_b', 'owner', 'Owner B');
insert into public.user_campus (user_id, tenant_id, campus_id) values (:'teacher_a', :'tenant_a', :'campus_a');
insert into public.user_campus (user_id, tenant_id, campus_id, is_active) values (:'teacher_a', :'tenant_a', :'campus_a2', false);
insert into public.staff (tenant_id, campus_id, user_id, employee_code, cnic, gender, full_name)
values (:'tenant_a', :'campus_a', :'teacher_a', 'E-FRM-1', '35202-5555555-1', 'female', 'Tahira Teacher') returning id as teacher_staff \gset

insert into public.branding_asset (tenant_id, campus_id, asset_type, storage_path, width_px, height_px, bytes, version, is_current) values
  (:'tenant_a', null, 'logo', :'tenant_a' || '/tenant/logo/2.png', 800, 800, 1000, 2, true),
  (:'tenant_a', null, 'logo', :'tenant_a' || '/tenant/logo/1.png', 800, 800, 1000, 1, false),
  (:'tenant_a', :'campus_a', 'logo', :'tenant_a' || '/campus/logo/1.png', 800, 800, 1000, 1, true),
  (:'tenant_b', null, 'logo', :'tenant_b' || '/tenant/logo/1.png', 800, 800, 1000, 1, true);

insert into public.user_notification (tenant_id, user_id, kind, title, read_at) values
  (:'tenant_a', :'teacher_a', 'test', 'Unread one', null),
  (:'tenant_a', :'teacher_a', 'test', 'Unread two', null),
  (:'tenant_a', :'teacher_a', 'test', 'Already read', now()),
  (:'tenant_a', :'owner_a', 'test', 'For the owner', null),
  (:'tenant_b', :'owner_b', 'test', 'For the other school', null);

insert into public.guardian (tenant_id, auth_user_id, name_en, phone_e164) values (:'tenant_a', :'parent_user', 'Parent One', '+923005557001');

select json_build_object('sub', :'owner_a', 'tenant_id', :'tenant_a', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_a', :'campus_a2'))::text as as_owner_a \gset
select json_build_object('sub', :'teacher_a', 'tenant_id', :'tenant_a', 'app_role', 'class_teacher', 'campus_ids', json_build_array(:'campus_a'))::text as as_teacher_a \gset
select json_build_object('sub', :'support_a', 'tenant_id', :'tenant_a', 'app_role', 'super_admin', 'campus_ids', json_build_array(:'campus_a'))::text as as_support_a \gset
select json_build_object('sub', :'owner_b', 'tenant_id', :'tenant_b', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_b'))::text as as_owner_b \gset
select json_build_object('sub', :'parent_user', 'tenant_id', :'tenant_a', 'app_role', 'parent')::text as as_parent \gset
select json_build_object('sub', :'student_user', 'tenant_id', :'tenant_a', 'app_role', 'student')::text as as_student \gset
select json_build_object('sub', :'stranger', 'app_role', 'none')::text as as_stranger \gset

-- Something waiting in the inbox: two student leave requests at the teacher's campus.
set local role authenticated;
select set_config('request.jwt.claims', :'as_owner_a', true);
select public.create_section(:'campus_a'::uuid, :'session_a'::uuid, :'class1_a'::uuid, 'A', 30) as section_a \gset
select public.create_student(:'campus_a'::uuid, 'Frame Kid', '2015-01-01'::date, 'male') as student_a \gset
select public.enrol_student(:'section_a'::uuid, :'student_a'::uuid) as enrolment_a \gset
reset role;
insert into public.student_leave_application (tenant_id, campus_id, session_id, enrolment_id, applied_by_user_id, applied_via, from_date, to_date, reason_category)
select :'tenant_a', :'campus_a', :'session_a', :'enrolment_a', :'owner_a', 'office', current_date + d, current_date + d, (enum_range(null::public.student_leave_category))[1]
  from generate_series(1, 2) d;
insert into public.student_portal_account (tenant_id, campus_id, student_id, user_id) values (:'tenant_a', :'campus_a', :'student_a', :'student_user');
insert into public.hostel_block (tenant_id, campus_id, code, name, gender, warden_staff_id) values (:'tenant_a', :'campus_a', 'G1', 'Girls Block', 'female', :'teacher_staff');

-- ── 1. what kind of function it is ───────────────────────────────────────────────────────────
select is((select prosecdef from pg_proc where oid = 'public.app_frame()'::regprocedure), false,
  'it runs with the caller''s own rights, so every row rule applies as it did to the separate reads');
select is((select provolatile::text from pg_proc where oid = 'public.app_frame()'::regprocedure), 's', 'it only reads');
select ok(not has_function_privilege('anon', 'public.app_frame()', 'execute'), 'someone who is not signed in cannot call it');
select ok(has_function_privilege('authenticated', 'public.app_frame()', 'execute'), 'a signed-in person can');

-- ── 2. a teacher ─────────────────────────────────────────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', :'as_teacher_a', true);
select public.app_frame()::text as f_teacher \gset

select is((:'f_teacher')::jsonb -> 'app_user' ->> 'app_role', 'class_teacher', 'the person''s role');
select is(((:'f_teacher')::jsonb -> 'app_user' ->> 'tenant_id')::uuid, :'tenant_a'::uuid, 'and their school');
select is((:'f_teacher')::jsonb -> 'app_user' ->> 'user_id' || '/' || ((:'f_teacher')::jsonb -> 'app_user' ->> 'full_name'), :'teacher_a' || '/Tahira Teacher', 'who they are, by id and by name');
select is((:'f_teacher')::jsonb -> 'tenant' ->> 'name', 'Frame School', 'the school''s name');
select is((:'f_teacher')::jsonb -> 'tenant' ->> 'name_ur', 'فریم اسکول', 'and its Urdu name');
select ok(((:'f_teacher')::jsonb -> 'tenant') ? 'setup_finished_at', 'whether set-up is finished travels with it');
select is((:'f_teacher')::jsonb ->> 'logo_path', :'tenant_a' || '/tenant/logo/2.png',
  'the school''s current logo, not an older one and not a campus''s own');
select is((:'f_teacher')::jsonb -> 'active_campus_ids', jsonb_build_array(:'campus_a'::uuid),
  'the campuses the person is assigned to, leaving out an assignment that was switched off');
select is((:'f_teacher')::jsonb ->> 'unread_notifications', '2', 'their own unread notifications: not the read one, not anybody else''s');
select is(((:'f_teacher')::jsonb ->> 'staff_id')::uuid, :'teacher_staff'::uuid, 'their staff record');
select is((:'f_teacher')::jsonb ->> 'hostel_warden', 'true', 'a teacher named as the warden of a block is told so');
select is((:'f_teacher')::jsonb -> 'features', public.resolved_features(), 'the modules are the ones resolved_features() gives');
select is(
  (:'f_teacher')::jsonb -> 'inbox',
  (select jsonb_agg(jsonb_build_object('queue', q.queue, 'waiting', q.waiting, 'oldest_at', q.oldest_at)) from public.approvals_inbox() q),
  'the inbox is the one approvals_inbox() gives');
select is(
  (select (e ->> 'waiting')::int from jsonb_array_elements((:'f_teacher')::jsonb -> 'inbox') e where e ->> 'queue' = 'student_leave'), 2,
  'with the two leave requests waiting at their campus');
select is(
  concat_ws('|', (:'f_teacher')::jsonb ->> 'features_error', (:'f_teacher')::jsonb ->> 'inbox_error', (:'f_teacher')::jsonb ->> 'hostel_warden_error'), '',
  'nothing failed');
select is((:'f_teacher')::jsonb ->> 'impersonated_name', null, 'outside a support session nobody is named');

-- ── 3. the campus list ───────────────────────────────────────────────────────────────────────
select set_config('request.jwt.claims', :'as_owner_a', true);
select public.app_frame()::text as f_owner \gset

select is(
  (select string_agg(c ->> 'code', ',' order by ord) from jsonb_array_elements((:'f_owner')::jsonb -> 'campuses') with ordinality as t(c, ord)),
  '00A,' || :'campus_a_code',
  'active campuses in the order of their codes; a closed campus is left out');
select is(
  (select string_agg(c ->> 'name', ',' order by (c ->> 'name_order')::int) from jsonb_array_elements((:'f_owner')::jsonb -> 'campuses') c),
  'Askari Campus,Zamzama Campus',
  'name_order lists them by name');
select is(
  (select string_agg(c ->> 'id', ',') from jsonb_array_elements((:'f_owner')::jsonb -> 'campuses') c where (c ->> 'oldest')::boolean),
  :'campus_a',
  'exactly one campus is marked as the oldest: the one opened first, whatever its code');
select is((:'f_owner')::jsonb ->> 'unread_notifications', '1', 'the owner has their own count');
select is((:'f_owner')::jsonb ->> 'staff_id', null, 'someone with no staff record has none');
select is((:'f_owner')::jsonb ->> 'hostel_warden', 'false', 'and is not a warden');
select is((:'f_owner')::jsonb -> 'active_campus_ids', '[]'::jsonb, 'an owner is not assigned campus by campus');

-- ── 4. another school sees only itself ───────────────────────────────────────────────────────
select set_config('request.jwt.claims', :'as_owner_b', true);
select public.app_frame()::text as f_b \gset
select is((:'f_b')::jsonb -> 'tenant' ->> 'name', 'Other Frame School', 'the other school gets its own name');
select is((:'f_b')::jsonb ->> 'logo_path', :'tenant_b' || '/tenant/logo/1.png', 'its own logo');
select is(
  (select string_agg(c ->> 'id', ',') from jsonb_array_elements((:'f_b')::jsonb -> 'campuses') c), :'campus_b',
  'its own campus and no other');
select is((:'f_b')::jsonb ->> 'unread_notifications', '1', 'and its own notifications');
select ok((:'f_b')::text not like '%' || :'tenant_a' || '%' and (:'f_b')::text not like '%Frame School","name_ur%',
  'nothing of the first school is anywhere in the answer');

-- ── 5. people with no staff account ──────────────────────────────────────────────────────────
select set_config('request.jwt.claims', :'as_parent', true);
select is(public.app_frame(), jsonb_build_object('signed_in', true, 'app_user', null, 'student_account_status', null, 'is_guardian', true),
  'a parent is told they are a parent and nothing about the school');
select set_config('request.jwt.claims', :'as_student', true);
select is(public.app_frame(), jsonb_build_object('signed_in', true, 'app_user', null, 'student_account_status', 'active', 'is_guardian', false),
  'a student with a portal account is told the account is active');
select set_config('request.jwt.claims', :'as_stranger', true);
select is(public.app_frame(), jsonb_build_object('signed_in', true, 'app_user', null, 'student_account_status', null, 'is_guardian', false),
  'someone who belongs to no school is told nothing');
select set_config('request.jwt.claims', json_build_object('app_role', 'none')::text, true);
select is(public.app_frame(), jsonb_build_object('signed_in', false), 'a token with no person in it gets nothing');

-- ── 6. a support session ─────────────────────────────────────────────────────────────────────
select set_config('request.jwt.claims', :'as_owner_a', true);
select public.grant_impersonation_consent(:'teacher_a'::uuid, 4) as consent_id \gset
select set_config('request.jwt.claims', :'as_support_a', true);
select public.start_impersonation(:'teacher_a'::uuid) ->> 'session_id' as imp_session \gset
select set_config(
  'request.jwt.claims',
  json_build_object('tenant_id', :'tenant_a', 'app_role', 'class_teacher', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'support_a',
                    'imp', json_build_object('sid', :'imp_session', 'sub', :'teacher_a', 'by', :'support_a'))::text,
  true);
select public.app_frame()::text as f_imp \gset
select is((:'f_imp')::jsonb ->> 'impersonated_name', 'Tahira Teacher', 'inside a support session the person being helped is named, for the banner');
select is((:'f_imp')::jsonb -> 'app_user' ->> 'app_role', 'super_admin', 'the account row is still the support person''s own, as it was before');

select public.end_impersonation(:'imp_session'::uuid);
select throws_like(
  $$ select public.app_frame() $$,
  '%IMPERSONATION_SESSION_ENDED%',
  'once the session has ended the frame is refused like every other read, so the app shows that it ended');
reset role;

-- A session that ended must not leave the rest of this file's checks half-done.
select is((select count(*)::int from public.impersonation_session where id = :'imp_session' and ended_at is not null), 1, 'the session is closed');

select * from finish();
rollback;
