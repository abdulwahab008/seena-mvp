-- Audit fix ACAD-01 / DB-09: after promotion a student has two active
-- enrolments (this year's and next year's). These tests run a real promotion
-- and check that everything which asks "which class is this student in?" gets
-- ONE answer: this year's class until the school switches session, next year's
-- class afterwards.
--
-- Cast: P1, P2 are promoted from Class 5 to Class 6. R1 repeats Class 5.
-- H1 is held (no decision, so no new enrolment). N1 is a new admission who is
-- enrolled only in next year's Class 5.
begin;
select plan(38);

select public.provision_tenant('test-current-enrol', 'Current Enrol Co', 'owner@currentenrol.test');
select id as tenant_id from public.tenant where slug = 'test-current-enrol' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session0_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as class5_id from public.class_level where tenant_id = :'tenant_id' and code = '5' \gset
select id as class6_id from public.class_level where tenant_id = :'tenant_id' and code = '6' \gset

select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as tm_uid \gset
select gen_random_uuid() as old_teacher_uid \gset
select gen_random_uuid() as new_teacher_uid \gset
select gen_random_uuid() as parent_uid \gset
insert into auth.users (id, email, aud, role, encrypted_password, email_confirmed_at) values
  (:'owner_uid', 'o@currentenrol.test', 'authenticated', 'authenticated', 'x', now()),
  (:'tm_uid', 'tm@currentenrol.test', 'authenticated', 'authenticated', 'x', now()),
  (:'old_teacher_uid', 'old@currentenrol.test', 'authenticated', 'authenticated', 'x', now()),
  (:'new_teacher_uid', 'new@currentenrol.test', 'authenticated', 'authenticated', 'x', now()),
  (:'parent_uid', 'p@currentenrol.test', 'authenticated', 'authenticated', 'x', now());
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Owner'),
  (:'tm_uid', :'tenant_id', 'transport_manager', 'Transport Manager'),
  (:'old_teacher_uid', :'tenant_id', 'class_teacher', 'Old Teacher'),
  (:'new_teacher_uid', :'tenant_id', 'class_teacher', 'New Teacher');

create temp table kid (code text primary key, sid uuid, old_eid uuid);
grant all on kid to authenticated;

-- ── Set-up as the owner ─────────────────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'owner_uid', 'tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);

select public.create_academic_session(:'campus_id'::uuid, 'next-year', (current_date + interval '1 year')::date, (current_date + interval '2 years' - interval '1 day')::date) as next_id \gset
select public.create_section(:'campus_id'::uuid, :'session0_id'::uuid, :'class5_id'::uuid, 'A', 40) as s5_old \gset
select public.create_section(:'campus_id'::uuid, :'next_id'::uuid, :'class6_id'::uuid, 'A', 40) as s6_new \gset
select public.create_section(:'campus_id'::uuid, :'next_id'::uuid, :'class5_id'::uuid, 'A', 40) as s5_new \gset

insert into kid (code, sid)
select c, public.create_student(:'campus_id'::uuid, 'Kid ' || c, '2015-01-01'::date, 'male') from unnest(array['P1', 'P2', 'R1', 'H1', 'N1']) c;
update kid set old_eid = public.enrol_student(:'s5_old'::uuid, sid) where code <> 'N1';
select public.enrol_student(:'s5_new'::uuid, sid) as n1_eid from kid where code = 'N1' \gset
select sid as p1 from kid where code = 'P1' \gset
select old_eid as p1_old from kid where code = 'P1' \gset
select sid as h1 from kid where code = 'H1' \gset
select old_eid as h1_old from kid where code = 'H1' \gset
select sid as r1 from kid where code = 'R1' \gset
select sid as n1 from kid where code = 'N1' \gset

select public.create_staff(:'campus_id'::uuid, 'Old Teacher', 'male', p_cnic => '42101-7654321-1') as old_staff_id \gset
select public.create_staff(:'campus_id'::uuid, 'New Teacher', 'female', p_cnic => '42101-7654321-2') as new_staff_id \gset
reset role;
update public.staff set user_id = :'old_teacher_uid'::uuid where id = :'old_staff_id'::uuid;
update public.staff set user_id = :'new_teacher_uid'::uuid where id = :'new_staff_id'::uuid;

-- A parent with portal access to P1, and a phone so messages can reach them.
insert into public.guardian (tenant_id, name_en, phone_e164, auth_user_id) values (:'tenant_id'::uuid, 'Parent of P1', '+923001110001', :'parent_uid'::uuid) returning id as g1_id \gset
insert into public.student_guardian (tenant_id, student_id, guardian_id, relationship, is_primary, receives_billing, portal_access)
values (:'tenant_id'::uuid, :'p1'::uuid, :'g1_id'::uuid, 'father', true, true, true);
insert into public.message_segment (tenant_id, campus_id, name, segment_type, definition) values
  (:'tenant_id'::uuid, :'campus_id'::uuid, 'Class 5 families', 'class_level', jsonb_build_object('class_level_id', :'class5_id'::uuid)),
  (:'tenant_id'::uuid, :'campus_id'::uuid, 'Class 6 families', 'class_level', jsonb_build_object('class_level_id', :'class6_id'::uuid)),
  (:'tenant_id'::uuid, :'campus_id'::uuid, 'Whole school', 'class_level', '{}'::jsonb);
select id as seg5 from public.message_segment where tenant_id = :'tenant_id' and name = 'Class 5 families' \gset
select id as seg6 from public.message_segment where tenant_id = :'tenant_id' and name = 'Class 6 families' \gset
select id as seg_all from public.message_segment where tenant_id = :'tenant_id' and name = 'Whole school' \gset

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'owner_uid', 'tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select public.assign_class_teacher(:'s5_old'::uuid, :'old_teacher_uid'::uuid, (current_date - 30));
select public.assign_class_teacher(:'s6_new'::uuid, :'new_teacher_uid'::uuid, (current_date - 30));

-- A bus seat for P1, taken while P1 is in Class 5.
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'tm_uid', 'tenant_id', :'tenant_id', 'app_role', 'transport_manager', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select public.save_transport_route(:'campus_id'::uuid, 'R-01', 'Morning Route', 'morning') as route_id \gset
select public.save_fare_slab(:'campus_id'::uuid, 'ZONE-A', 'Zone A', 350000, '2026-01-01') as slab_id \gset
select public.add_transport_stop(:'route_id'::uuid, 'Gate', null, null, null, '06:45', '14:10', :'slab_id'::uuid) as stop_id \gset
select public.save_transport_vehicle(:'campus_id'::uuid, 'BUS-01', 40) as bus_id \gset
select public.add_vehicle_document(:'bus_id'::uuid, t::public.transport_doc_type, '2035-01-01') from (values ('fitness'), ('insurance'), ('token_tax')) y(t);
select public.save_transport_crew(:'campus_id'::uuid, 'Driver', '35202-2222222-1', 'driver', null, 'L1', 'HTV', '2035-01-01', '2026-01-01') as driver_id \gset
select public.assign_transport_trip(:'route_id'::uuid, :'bus_id'::uuid, :'driver_id'::uuid, '2026-08-01');
select public.allocate_transport(:'p1'::uuid, :'stop_id'::uuid, :'stop_id'::uuid, current_date) as alloc_id \gset

-- ── Promote ─────────────────────────────────────────────────────────────────
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'owner_uid', 'tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select public.start_session_rollover(:'campus_id'::uuid, :'session0_id'::uuid, :'next_id'::uuid);
select id as run_id from public.session_rollover_run where to_session_id = :'next_id'::uuid \gset
select public.set_rollover_decision(:'run_id'::uuid, sid, 'promote', :'class6_id'::uuid) from kid where code in ('P1', 'P2');
select public.set_rollover_decision(:'run_id'::uuid, sid, 'retain', null) from kid where code = 'R1';
select public.set_rollover_decision(:'run_id'::uuid, sid, 'hold', null) from kid where code = 'H1';
select public.execute_rollover_batch(:'run_id'::uuid, 200);
select id as p1_new from public.enrolment where student_id = :'p1'::uuid and session_id = :'next_id'::uuid \gset
select id as r1_new from public.enrolment where student_id = :'r1'::uuid and session_id = :'next_id'::uuid \gset

-- ═════════════════════════════════════════════════════════════════════════════
-- After promotion, BEFORE the school switches session: this year still counts.
-- ═════════════════════════════════════════════════════════════════════════════
select is(
  (select count(*)::int from public.enrolment where student_id = :'p1'::uuid and status = 'active' and deleted_at is null),
  2, 'the starting point: a promoted student has two active enrolments');
select is(
  (select previous_enrolment_id from public.enrolment where id = :'p1_new'::uuid),
  :'p1_old'::uuid, 'last year''s enrolment is kept as the history behind the new one');
select is(
  (select status::text from public.enrolment where id = :'p1_old'::uuid),
  'active', 'last year''s enrolment is not closed (closing it would end the bus seat and empty last year''s reports)');
select is(app.fn_current_enrolment_id(:'p1'::uuid), :'p1_old'::uuid, 'before the switch, a promoted student''s current enrolment is this year''s');
select is(app.fn_current_enrolment_id(:'n1'::uuid), :'n1_eid'::uuid, 'a new admission for next year has that enrolment as current: it is the only one');
select is(
  (select count(*)::int from public.enrolment e where e.tenant_id = :'tenant_id'::uuid and public.is_current(e)),
  5, 'before the switch: exactly one current enrolment per student (5 students, 8 active rows)');
select is(
  (select count(*)::int from public.enrolment e where e.tenant_id = :'tenant_id'::uuid and e.status = 'active' and e.deleted_at is null),
  8, '...while the raw "active" count is 8, which is what every page used to show');
select is(
  (select students::int from public.fee_class_report(current_date - 30, current_date) where class_level_id = :'class5_id'::uuid),
  5, 'before the switch: the class fee report counts Class 5 once per student');
select is(
  (select coalesce(sum(students), 0)::int from public.fee_class_report(current_date - 30, current_date) where class_level_id = :'class6_id'::uuid),
  0, 'before the switch: nobody is counted in Class 6 yet');
select is(
  (select enrolment_id from public.transport_allocation where id = :'alloc_id'::uuid),
  :'p1_old'::uuid, 'before the switch: the bus seat stays on this year''s enrolment');

reset role;
select set_config('request.jwt.claims', '', true);
select ok(public.student_matches_segment(:'p1'::uuid, :'seg5'::uuid), 'before the switch: a "Class 5" message still includes the promoted student');
select ok(not public.student_matches_segment(:'p1'::uuid, :'seg6'::uuid), 'before the switch: a "Class 6" message does not include them yet');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'owner_uid', 'tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select is(
  (select count(*)::int from public.resolve_segment(:'seg_all'::uuid, current_date) where student_id = :'p1'::uuid),
  1, 'before the switch: a whole-school message reaches the promoted student''s family once, not twice');
select is(
  (select enrolment_id from public.resolve_segment(:'seg_all'::uuid, current_date) where student_id = :'p1'::uuid),
  :'p1_old'::uuid, '...and it is addressed from this year''s class');

select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'old_teacher_uid', 'tenant_id', :'tenant_id', 'app_role', 'class_teacher', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select ok(app.fn_teaches_student(:'p1'::uuid), 'before the switch: this year''s class teacher still teaches the promoted student');
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'new_teacher_uid', 'tenant_id', :'tenant_id', 'app_role', 'class_teacher', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select ok(not app.fn_teaches_student(:'p1'::uuid), 'before the switch: next year''s class teacher does not have the student yet');

select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'parent_uid', 'tenant_id', :'tenant_id', 'app_role', 'parent', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select is(
  (select count(*)::int from public.enrolment e where e.status = 'active'),
  2, 'the parent can see both of the child''s active enrolments (this is what doubled the portal)');
select is(
  (select count(*)::int from public.enrolment e where e.status = 'active' and public.is_current(e)),
  1, 'with the current filter the parent sees the child once');
select is(app.fn_my_class_level_ids(), array[:'class5_id'::uuid], 'before the switch: the family is shown Class 5 content only');
select is((select count(*)::int from public.my_children_syllabus_visibility()), 1, 'one syllabus row per child');

-- ═════════════════════════════════════════════════════════════════════════════
-- The school switches to the new session.
-- ═════════════════════════════════════════════════════════════════════════════
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'owner_uid', 'tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);
-- Pupils are still in the old year at this point, so the switch has to be confirmed (ACAD-15).
select public.set_current_session(:'next_id'::uuid, true);

select is(app.fn_current_enrolment_id(:'p1'::uuid), :'p1_new'::uuid, 'after the switch: the promoted student''s current enrolment is Class 6');
select is(app.fn_current_enrolment_id(:'r1'::uuid), :'r1_new'::uuid, 'after the switch: the repeating student''s current enrolment is the new Class 5 row');
select is(app.fn_current_enrolment_id(:'h1'::uuid), :'h1_old'::uuid, 'after the switch: a held student keeps last year''s enrolment as current, so they do not vanish');
select is(
  (select count(*)::int from public.enrolment e where e.tenant_id = :'tenant_id'::uuid and public.is_current(e)),
  5, 'after the switch: still exactly one current enrolment per student');
select is(
  (select students::int from public.fee_class_report(current_date - 30, current_date) where class_level_id = :'class6_id'::uuid),
  2, 'after the switch: Class 6 has the two promoted students');
select is(
  (select students::int from public.fee_class_report(current_date - 30, current_date) where class_level_id = :'class5_id'::uuid),
  3, 'after the switch: Class 5 has the repeater, the held student and the new admission, and not the two who moved up');
select is(
  (select enrolment_id from public.transport_allocation where id = :'alloc_id'::uuid),
  :'p1_new'::uuid, 'after the switch: the bus seat has followed the student, so fees go on this year''s ledger');
select is(
  (select ends_on from public.transport_allocation where id = :'alloc_id'::uuid),
  null::date, '...and the seat was not ended');
select is(
  (select count(*)::int from public.resolve_segment(:'seg_all'::uuid, current_date) where student_id = :'p1'::uuid),
  1, 'after the switch: a whole-school message still reaches the family once');
select is(
  (select count(*)::int from public.resolve_segment(:'seg5'::uuid, current_date) where student_id = :'p1'::uuid),
  0, 'after the switch: a "Class 5" message no longer goes to the family of a child now in Class 6');
select is(
  (select count(*)::int from public.resolve_segment(:'seg6'::uuid, current_date) where student_id = :'p1'::uuid),
  1, 'after the switch: a "Class 6" message does');

reset role;
select set_config('request.jwt.claims', '', true);
select is(app.fn_carry_allocations_forward(:'tenant_id'::uuid), 0, 'carrying allocations forward a second time moves nothing');
select ok(not public.student_matches_segment(:'p1'::uuid, :'seg5'::uuid), 'after the switch: the single-student check agrees (not Class 5)');
select ok(public.student_matches_segment(:'p1'::uuid, :'seg6'::uuid), 'after the switch: the single-student check agrees (Class 6)');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'old_teacher_uid', 'tenant_id', :'tenant_id', 'app_role', 'class_teacher', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select ok(not app.fn_teaches_student(:'p1'::uuid), 'after the switch: last year''s class teacher no longer has access to the promoted student');
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'new_teacher_uid', 'tenant_id', :'tenant_id', 'app_role', 'class_teacher', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select ok(app.fn_teaches_student(:'p1'::uuid), 'after the switch: this year''s class teacher does');

select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'parent_uid', 'tenant_id', :'tenant_id', 'app_role', 'parent', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select is(app.fn_my_class_level_ids(), array[:'class6_id'::uuid], 'after the switch: the family is shown Class 6 content only');
select is(
  (select e.id from public.enrolment e where e.status = 'active' and public.is_current(e)),
  :'p1_new'::uuid, 'after the switch: the portal''s one enrolment for the child is Class 6');

reset role;
select * from finish();
rollback;
