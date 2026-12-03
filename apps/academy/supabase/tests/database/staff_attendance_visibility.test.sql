-- Staff attendance: a colleague cannot read anyone else's; the principal and HR read their campus.
begin;
select plan(4);

select public.provision_tenant('test-attvis-co', 'Att Vis Co', 'owner@attvis.test') as tenant_id \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select gen_random_uuid() as t_uid \gset
select gen_random_uuid() as r_uid \gset
select gen_random_uuid() as p_uid \gset
select gen_random_uuid() as hr_uid \gset
insert into auth.users (id, email, aud, role, encrypted_password) values
  (:'t_uid', 't@attvis.test', 'authenticated', 'authenticated', 'x'), (:'r_uid', 'r@attvis.test', 'authenticated', 'authenticated', 'x'),
  (:'p_uid', 'p@attvis.test', 'authenticated', 'authenticated', 'x'), (:'hr_uid', 'hr@attvis.test', 'authenticated', 'authenticated', 'x');
insert into public.staff (tenant_id, campus_id, employee_code, cnic, gender, full_name, user_id) values
  (:'tenant_id', :'campus_id', 'V1', '35202-4444444-4', 'female', 'Teacher', :'t_uid'),
  (:'tenant_id', :'campus_id', 'V2', '35202-5555555-5', 'male', 'Receptionist', :'r_uid');
insert into public.staff_attendance (tenant_id, campus_id, staff_id, att_date, status, source)
select :'tenant_id', :'campus_id', s.id, current_date, 'late', 'manual' from public.staff s where s.tenant_id = :'tenant_id';

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'t_uid', 'tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select is((select count(*)::int from public.staff_attendance), 1, 'a teacher reads only their own attendance');
select set_config('request.jwt.claims', json_build_object('sub', :'r_uid', 'tenant_id', :'tenant_id', 'app_role', 'receptionist', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select is((select count(*)::int from public.staff_attendance where staff_id <> (select id from public.staff where user_id = :'r_uid')), 0, 'the receptionist cannot read a colleague''s');
select set_config('request.jwt.claims', json_build_object('sub', :'p_uid', 'tenant_id', :'tenant_id', 'app_role', 'principal', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select is((select count(*)::int from public.staff_attendance), 2, 'the principal reads the whole campus');
select set_config('request.jwt.claims', json_build_object('sub', :'hr_uid', 'tenant_id', :'tenant_id', 'app_role', 'hr_manager', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select is((select count(*)::int from public.staff_attendance), 2, 'and so does HR');

select * from finish();
rollback;
