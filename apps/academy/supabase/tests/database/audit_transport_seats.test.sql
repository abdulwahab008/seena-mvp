-- pgTAP tests for audit step 3.33b (ACADEMY_AUDIT.md: HR-18).
--
-- A bus seat is checked for the whole time the student will ride: on the start date, and on
-- every later date on which the route gains a rider or changes its bus.
begin;
select plan(12);

select public.provision_tenant('test-audit333b-t', 'Audit 333b T', 'owner@audit333b-t.test');
select id as tenant_id from public.tenant where slug = 'test-audit333b-t' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as class1_id from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset

select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as tm_uid \gset
insert into auth.users (id, email, aud, role, encrypted_password) values
  (:'owner_uid', 'o@audit333b-t.test', 'authenticated', 'authenticated', 'x'), (:'tm_uid', 'tm@audit333b-t.test', 'authenticated', 'authenticated', 'x');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Owner'), (:'tm_uid', :'tenant_id', 'transport_manager', 'Transport Manager');
insert into public.user_campus (user_id, tenant_id, campus_id) values (:'tm_uid', :'tenant_id', :'campus_id');
select json_build_object('sub', :'owner_uid', 'tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text as owner_claims \gset
select json_build_object('sub', :'tm_uid', 'tenant_id', :'tenant_id', 'app_role', 'transport_manager', 'campus_ids', json_build_array(:'campus_id'))::text as tm_claims \gset

create temp table stu (n int primary key, sid uuid);
grant all on stu to authenticated;

set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.set_class_level_active(id, false) from public.class_level where tenant_id = :'tenant_id' and code <> '1';
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'class1_id'::uuid, 'A', 40) as section_id \gset
insert into stu (n, sid) select i, public.create_student(:'campus_id'::uuid, 'Rider ' || i, '2015-01-01'::date, 'male') from generate_series(1, 7) i;
select public.enrol_student(:'section_id'::uuid, sid) from stu;

-- One route, two stops, a 3-seat van from 1 August 2026.
select set_config('request.jwt.claims', :'tm_claims', true);
select public.save_transport_route(:'campus_id'::uuid, 'R-33', 'Short Route', 'morning') as route \gset
select public.save_fare_slab(:'campus_id'::uuid, 'ZONE-A', 'Zone A', 300000, '2026-01-01') as za \gset
select public.add_transport_stop(:'route'::uuid, 'Gate', null, null, null, '06:45', '14:10', :'za'::uuid) as stop_1 \gset
select public.add_transport_stop(:'route'::uuid, 'Market', null, null, null, '06:55', '14:00', :'za'::uuid) as stop_2 \gset
select public.save_transport_vehicle(:'campus_id'::uuid, 'VAN-3', 3) as van3 \gset
select public.save_transport_vehicle(:'campus_id'::uuid, 'CAR-2', 2) as car2 \gset
select public.add_vehicle_document(v::uuid, t::public.transport_doc_type, '2030-01-01')
  from (values (:'van3'), (:'car2')) x(v), (values ('fitness'), ('insurance'), ('token_tax')) y(t);
select public.save_transport_crew(:'campus_id'::uuid, 'Driver', '35202-3333333-1', 'driver', null, 'L1', 'HTV', '2030-01-01', '2026-01-01') as drv \gset
select public.assign_transport_trip(:'route'::uuid, :'van3'::uuid, :'drv'::uuid, '2026-08-01');
select id as assignment_id from public.transport_trip_assignment where route_id = :'route' \gset

-- Two riders today, a third already booked to start on 1 February.
select public.allocate_transport((select sid from stu where n = 1), :'stop_1'::uuid, :'stop_1'::uuid, '2026-12-01') as alloc_1 \gset
select public.allocate_transport((select sid from stu where n = 2), :'stop_1'::uuid, :'stop_1'::uuid, '2026-12-01') as alloc_2 \gset
select public.allocate_transport((select sid from stu where n = 3), :'stop_1'::uuid, :'stop_1'::uuid, '2027-02-01') as alloc_3 \gset
select is((select count(*)::int from public.transport_allocation where route_id = :'route'), 3, 'three students hold a seat on the 3-seat van, one of them from February');

-- ── a seat that is free today but taken from February ────────────────────────
select throws_ok(format($$ select public.allocate_transport(%L, %L, %L, '2026-12-05') $$, (select sid from stu where n = 4), :'stop_1', :'stop_1'),
                 '53400', 'ROUTE_FULL (3/3) from 2027-02-01', 'a fourth student is refused from today: the van is full from 1 February');
select throws_ok(format($$ select public.allocate_transport(%L, %L, %L, '2027-03-01') $$, (select sid from stu where n = 4), :'stop_1', :'stop_1'),
                 '53400', 'ROUTE_FULL (3/3)', 'and refused from March, when it is full on the start date itself');
select is((select count(*)::int from public.transport_allocation where student_id = (select sid from stu where n = 4)), 0, 'the refused student holds no seat');

-- A rider who already has a seat can change stop on the full route: their own seat is not counted twice.
select lives_ok(format($$ select public.move_transport_allocation(%L, %L, %L, '2027-02-10') $$, (select sid from stu where n = 1), :'stop_2', :'stop_2'),
                'a rider on the full route can still move to another stop');

-- ── a seat is given up before February: the place is free for good ───────────
select public.end_transport_allocation(:'alloc_2'::uuid, '2027-01-15');
select lives_ok(format($$ select public.allocate_transport(%L, %L, %L, '2027-01-16') $$, (select sid from stu where n = 4), :'stop_1', :'stop_1'),
                'once a rider leaves on 15 January, the fourth student can start on the 16th');
select throws_ok(format($$ select public.allocate_transport(%L, %L, %L, '2026-12-05') $$, (select sid from stu where n = 5), :'stop_1', :'stop_1'),
                 '53400', 'ROUTE_FULL (3/3) from 2027-02-01', 'a fifth student cannot start in December: from February the van is full again');

-- ── a smaller vehicle takes over later ───────────────────────────────────────
-- Riders from February: students 1, 3 and 4. Student 3 gives up the seat before starting, so two remain.
select public.end_transport_allocation(:'alloc_3'::uuid, '2026-12-11');
select public.end_transport_assignment(:'assignment_id'::uuid, '2027-05-31');
select public.assign_transport_trip(:'route'::uuid, :'car2'::uuid, :'drv'::uuid, '2027-06-01');
select throws_ok(format($$ select public.allocate_transport(%L, %L, %L, '2027-02-01') $$, (select sid from stu where n = 5), :'stop_1', :'stop_1'),
                 '53400', 'ROUTE_FULL (2/2) from 2027-06-01', 'a third rider is refused: the 2-seat car that takes over in June is already full');
select public.end_transport_allocation(a.id, '2027-05-31') from public.transport_allocation a
 where a.student_id = (select sid from stu where n = 4) and a.ends_on is null;
select lives_ok(format($$ select public.allocate_transport(%L, %L, %L, '2027-02-01') $$, (select sid from stu where n = 5), :'stop_1', :'stop_1'),
                'when one of the two leaves before June, the third rider fits');

-- ── a day with no vehicle ────────────────────────────────────────────────────
select id as assignment_2 from public.transport_trip_assignment where route_id = :'route' and vehicle_id = :'car2' \gset
select public.end_transport_assignment(:'assignment_2'::uuid, '2027-08-31');
select throws_ok(format($$ select public.allocate_transport(%L, %L, %L, '2027-09-01') $$, (select sid from stu where n = 6), :'stop_1', :'stop_1'),
                 '22023', 'ROUTE_NO_VEHICLE', 'a start date with no vehicle on the route is still refused');
reset role;
select ok(not has_function_privilege('authenticated', 'app.fn_transport_allocate(uuid, uuid, uuid, date, boolean)', 'execute'),
          'the inner function stays closed to signed-in users');
select is((select count(*)::int from public.transport_allocation a where a.route_id = :'route' and a.starts_on <= '2027-07-01' and (a.ends_on is null or a.ends_on >= '2027-07-01')),
          2, 'in July the 2-seat car carries exactly two riders');

select * from finish();
rollback;
