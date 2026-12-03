-- Grievances, disciplinary entries and complaint tickets reach the people involved through the bell,
-- a staff member reads their own disciplinary entries, and tickets are opened only within one's school.
begin;
select plan(10);

select public.provision_tenant('test-cases-co', 'Cases Co', 'owner@cases.test') as tenant_id \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select public.provision_tenant('test-cases-other', 'Other Cases Co', 'owner@othercases.test') as other_tenant \gset
select id as other_campus from public.campus where tenant_id = :'other_tenant' \gset
select gen_random_uuid() as hr_uid \gset
select gen_random_uuid() as t_uid \gset
select gen_random_uuid() as p_uid \gset
insert into auth.users (id, email, aud, role, encrypted_password) values
  (:'hr_uid', 'hr@cases.test', 'authenticated', 'authenticated', 'x'),
  (:'t_uid', 't@cases.test', 'authenticated', 'authenticated', 'x'),
  (:'p_uid', 'p@cases.test', 'authenticated', 'authenticated', 'x');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'hr_uid', :'tenant_id', 'hr_manager', 'HR'), (:'t_uid', :'tenant_id', 'subject_teacher', 'Teacher'), (:'p_uid', :'tenant_id', 'principal', 'Principal');
insert into public.user_campus (user_id, tenant_id, campus_id) values (:'t_uid', :'tenant_id', :'campus_id'), (:'p_uid', :'tenant_id', :'campus_id');
insert into public.staff (tenant_id, campus_id, employee_code, cnic, gender, full_name, user_id)
values (:'tenant_id', :'campus_id', 'C1', '35202-3333333-3', 'female', 'Teacher One', :'t_uid') returning id as t_staff \gset

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'t_uid', 'tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select public.raise_staff_grievance('workload', 'Too many periods', 'I have 38 periods a week') as g \gset
reset role;
select is((select count(*)::int from public.user_notification where user_id = :'hr_uid' and kind = 'grievance'), 1, 'HR is told about a new grievance');
select is((select count(*)::int from public.user_notification where user_id = :'p_uid' and kind = 'grievance'), 0, 'the principal is not');
select ok((select body not like '%Teacher One%' from public.user_notification where user_id = :'hr_uid' and kind = 'grievance'), 'and the notice does not name who raised it');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'hr_uid', 'tenant_id', :'tenant_id', 'app_role', 'hr_manager', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select public.handle_staff_grievance(:'g', 'resolved', 'Timetable rebalanced');
reset role;
select is((select body from public.user_notification where user_id = :'t_uid' and kind = 'grievance'), 'Timetable rebalanced', 'the teacher is told the outcome');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'p_uid', 'tenant_id', :'tenant_id', 'app_role', 'principal', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select public.issue_disciplinary_action(:'t_staff'::uuid, 'show_cause', 'Late three days running', 5::smallint);
reset role;
select is((select count(*)::int from public.user_notification where user_id = :'t_uid' and kind = 'disciplinary'), 1, 'the staff member is told about a show-cause notice');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'t_uid', 'tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select is((select count(*)::int from public.staff_disciplinary where staff_id = :'t_staff'), 1, 'and can read their own entry');
select throws_ok(format($$ select public.create_support_ticket(%L, 'other', 'Other school', 'Should not work') $$, :'other_campus'), '42501', 'FORBIDDEN', 'staff cannot open a ticket on another school''s campus');

select set_config('request.jwt.claims', json_build_object('sub', :'p_uid', 'tenant_id', :'tenant_id', 'app_role', 'principal', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select public.create_support_ticket(:'campus_id', 'transport', 'Van late', 'Received by phone.') ->> 'id' as ticket \gset
select lives_ok(format($$ select public.assign_support_ticket(%L, %L) $$, :'ticket', :'t_uid'), 'the front desk logs a complaint and assigns it');
reset role;
select is((select assigned_to from public.support_ticket where id = :'ticket'), :'t_uid'::uuid, 'the ticket is assigned');
select is((select count(*)::int from public.user_notification where user_id = :'t_uid' and kind = 'ticket'), 1, 'and the assignee is told');

select * from finish();
rollback;
