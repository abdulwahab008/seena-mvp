begin;
select plan(7);

select public.provision_tenant('test-multi-dept', 'Multi Dept', 'owner@multidept.test') as tenant_id \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' limit 1 \gset
select gen_random_uuid() as uid \gset
insert into auth.users (id, email, aud, role, encrypted_password) values (:'uid', 'p@multidept.test', 'authenticated', 'authenticated', 'x');
insert into public.staff (tenant_id, campus_id, employee_code, cnic, gender, full_name)
values (:'tenant_id', :'campus_id', 'MD-1', '42101-5559991-1', 'female', 'Two Hats') returning id as staff_id \gset

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'uid', 'tenant_id', :'tenant_id', 'app_role', 'owner')::text, true);
select public.upsert_department('SCI', 'Science') ->> 'id' as sci_id \gset
select public.upsert_department('MATH', 'Maths') ->> 'id' as math_id \gset

select public.add_staff_department(:'staff_id', :'sci_id');
select public.add_staff_department(:'staff_id', :'math_id');
select is((select count(*)::int from public.staff_department where staff_id = :'staff_id'), 2, 'a teacher is in two departments');
select is((select department_id from public.staff where id = :'staff_id'), :'sci_id'::uuid, 'the first one is their main department');

select throws_ok(format($$ select public.delete_department(%L) $$, :'math_id'), 'P0001', 'DEPARTMENT_IN_USE', 'a department with a member who has another main department is still in use');

select public.remove_staff_department(:'staff_id', :'sci_id');
select is((select department_id from public.staff where id = :'staff_id'), :'math_id'::uuid, 'leaving the main department makes the other one main');
select is((select array_agg(department_id) from public.staff_department where staff_id = :'staff_id'), array[:'math_id'::uuid], 'and only that membership is left');

select public.assign_staff_department(:'staff_id', :'sci_id');
select is((select array_agg(department_id) from public.staff_department where staff_id = :'staff_id'), array[:'sci_id'::uuid], 'reassigning the main department moves them');

select set_config('request.jwt.claims', json_build_object('sub', :'uid', 'tenant_id', :'tenant_id', 'app_role', 'subject_teacher')::text, true);
select throws_ok(format($$ select public.add_staff_department(%L, %L) $$, :'staff_id', :'math_id'), '42501', 'FORBIDDEN', 'a teacher cannot change departments');

select * from finish();
rollback;
