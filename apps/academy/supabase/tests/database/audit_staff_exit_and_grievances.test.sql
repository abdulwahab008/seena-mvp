-- pgTAP tests for audit step 3.33a (ACADEMY_AUDIT.md: HR-10, HR-13, HR-11).
--
-- Registering staff never fails over the login; a leaver is not signed off while they hold
-- library books or stand on the timetable; a grievance about a handler is hidden from that
-- handler and its handling is in the audit log without its text.
begin;
select plan(46);

select app.fn_karachi_today() as today \gset

-- ── fixtures ─────────────────────────────────────────────────────────────────
select public.provision_tenant('test-audit333a-a', 'Audit 333a A', 'owner@audit333a-a.test');
select id as tenant_id from public.tenant where slug = 'test-audit333a-a' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as class1 from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
-- A second school with nobody but its owner and one teacher.
select public.provision_tenant('test-audit333a-z', 'Audit 333a Z', 'owner@audit333a-z.test');
select id as tenant_z from public.tenant where slug = 'test-audit333a-z' \gset
select id as campus_z from public.campus where tenant_id = :'tenant_z' \gset

select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as admin_uid \gset
select gen_random_uuid() as hr_uid \gset
select gen_random_uuid() as prin_uid \gset
select gen_random_uuid() as lib_uid \gset
select gen_random_uuid() as t1_uid \gset
select gen_random_uuid() as t2_uid \gset
select gen_random_uuid() as zowner_uid \gset
select gen_random_uuid() as zteacher_uid \gset
insert into auth.users (id, email, aud, role, encrypted_password) values
  (:'owner_uid', 'o@audit333a-a.test', 'authenticated', 'authenticated', 'x'), (:'admin_uid', 'sa@audit333a-a.test', 'authenticated', 'authenticated', 'x'),
  (:'hr_uid', 'h@audit333a-a.test', 'authenticated', 'authenticated', 'x'), (:'prin_uid', 'p@audit333a-a.test', 'authenticated', 'authenticated', 'x'),
  (:'lib_uid', 'l@audit333a-a.test', 'authenticated', 'authenticated', 'x'), (:'t1_uid', 't1@audit333a-a.test', 'authenticated', 'authenticated', 'x'),
  (:'t2_uid', 't2@audit333a-a.test', 'authenticated', 'authenticated', 'x'), (:'zowner_uid', 'o@audit333a-z.test', 'authenticated', 'authenticated', 'x'),
  (:'zteacher_uid', 't@audit333a-z.test', 'authenticated', 'authenticated', 'x');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Olivia Owner'), (:'admin_uid', :'tenant_id', 'super_admin', 'Sam Admin'), (:'hr_uid', :'tenant_id', 'hr_manager', 'Hina HR'),
  (:'prin_uid', :'tenant_id', 'principal', 'Peter Principal'), (:'lib_uid', :'tenant_id', 'librarian', 'Lubna Librarian'),
  (:'t1_uid', :'tenant_id', 'subject_teacher', 'Tariq Teacher'), (:'t2_uid', :'tenant_id', 'subject_teacher', 'Tania Teacher'),
  (:'zowner_uid', :'tenant_z', 'owner', 'Zed Owner'), (:'zteacher_uid', :'tenant_z', 'subject_teacher', 'Zara Teacher');
insert into public.user_campus (user_id, tenant_id, campus_id)
select u, :'tenant_id'::uuid, :'campus_id'::uuid from unnest(array[:'hr_uid', :'prin_uid', :'lib_uid', :'t1_uid', :'t2_uid']::uuid[]) u;
insert into public.staff (tenant_id, campus_id, user_id, employee_code, cnic, gender, full_name) values
  (:'tenant_id', :'campus_id', :'t1_uid', 'A33-1', '42101-3333333-1', 'male', 'Tariq Teacher'),
  (:'tenant_id', :'campus_id', :'t2_uid', 'A33-2', '42101-3333333-2', 'female', 'Tania Teacher');
select id as s1 from public.staff where tenant_id = :'tenant_id' and employee_code = 'A33-1' \gset
select id as s2 from public.staff where tenant_id = :'tenant_id' and employee_code = 'A33-2' \gset

select json_build_object('sub', :'owner_uid', 'tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text as owner_claims \gset
select json_build_object('sub', :'admin_uid', 'tenant_id', :'tenant_id', 'app_role', 'super_admin', 'campus_ids', json_build_array(:'campus_id'))::text as admin_claims \gset
select json_build_object('sub', :'hr_uid', 'tenant_id', :'tenant_id', 'app_role', 'hr_manager', 'campus_ids', json_build_array(:'campus_id'))::text as hr_claims \gset
select json_build_object('sub', :'prin_uid', 'tenant_id', :'tenant_id', 'app_role', 'principal', 'campus_ids', json_build_array(:'campus_id'))::text as prin_claims \gset
select json_build_object('sub', :'lib_uid', 'tenant_id', :'tenant_id', 'app_role', 'librarian', 'campus_ids', json_build_array(:'campus_id'))::text as lib_claims \gset
select json_build_object('sub', :'t1_uid', 'tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'campus_id'))::text as t1_claims \gset
select json_build_object('sub', :'zteacher_uid', 'tenant_id', :'tenant_z', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'campus_z'))::text as zteacher_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'parent')::text as parent_claims \gset

-- The first teacher holds a library book, owes a fine, teaches two periods and is a class teacher.
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.set_class_level_active(id, false) from public.class_level where tenant_id = :'tenant_id' and code <> '1';
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'class1'::uuid, 'A', 40) as section_id \gset
reset role;
insert into public.library_title (tenant_id, title) values (:'tenant_id', 'Teaching Physics') returning id as title_id \gset
insert into public.library_copy (tenant_id, campus_id, title_id, accession_no, barcode, status)
values (:'tenant_id', :'campus_id', :'title_id', 'ACC-33', 'BC33', 'issued') returning id as copy_id \gset
insert into public.library_loan (tenant_id, campus_id, copy_id, borrower_id, borrower_role, issued_at, due_on, policy_snapshot)
values (:'tenant_id', :'campus_id', :'copy_id', :'t1_uid', 'teacher', now() - interval '20 days', :'today'::date - 5, '{}'::jsonb) returning id as loan_id \gset
insert into public.library_fine (tenant_id, campus_id, loan_id, borrower_id, accrual_date, days_overdue, amount)
values (:'tenant_id', :'campus_id', :'loan_id', :'t1_uid', :'today'::date, 5, 2500);
insert into public.subject (tenant_id, code, name_en, name_ur) values (:'tenant_id', 'A33-PHY', 'Physics', 'طبیعیات') returning id as subject_id \gset
insert into public.timetable_version (tenant_id, campus_id, session_id, shift, name, status, published_at, version_no, effective_from)
values (:'tenant_id', :'campus_id', :'session_id', 'MORNING', 'Term timetable', 'PUBLISHED', now(), 1, :'today'::date - 30) returning id as ver \gset
insert into public.timetable_slot (tenant_id, campus_id, timetable_version_id, section_id, weekday, period_no, subject_id, staff_id) values
  (:'tenant_id', :'campus_id', :'ver', :'section_id', 1, 1, :'subject_id', :'t1_uid'),
  (:'tenant_id', :'campus_id', :'ver', :'section_id', 2, 1, :'subject_id', :'t1_uid'),
  (:'tenant_id', :'campus_id', :'ver', :'section_id', 3, 1, :'subject_id', :'t2_uid');
insert into public.section_class_teacher (tenant_id, campus_id, session_id, section_id, staff_id, effective_from)
values (:'tenant_id', :'campus_id', :'session_id', :'section_id', :'t1_uid', :'today'::date - 30);

-- ── grants ───────────────────────────────────────────────────────────────────
select ok(
  not has_function_privilege('anon', 'public.staff_exit_checks(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.complete_staff_exit(uuid, boolean)', 'execute')
  and not has_function_privilege('anon', 'public.raise_staff_grievance(text, text, text, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.staff_grievance_handlers()', 'execute')
  and not has_function_privilege('authenticated', 'app.fn_staff_exit_checks(uuid, date)', 'execute'),
  'none of the new functions is open to someone who is not signed in, and the inner check is not callable from the API'
);
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('complete_staff_exit', 'raise_staff_grievance')), 2,
  'the older forms of the two changed functions are gone');

-- ── HR-10: registering staff does not fail over the login ────────────────────
set local role authenticated;
select set_config('request.jwt.claims', :'hr_claims', true);
select public.register_staff_member(p_campus_id => :'campus_id'::uuid, p_full_name => 'Nadia New', p_gender => 'female', p_cnic => '35202-7777777-1',
  p_role => 'subject_teacher', p_email => 'nadia@audit333a-a.test') as reg_hr \gset
select is((:'reg_hr'::jsonb ->> 'login_skipped')::boolean, true, 'HR-10: the HR manager registers someone with an email: the answer says the login was left out');
select is(:'reg_hr'::jsonb ->> 'invitation_id', null, 'HR-10: no invitation was made');
reset role;
select is((select count(*)::int from public.staff where tenant_id = :'tenant_id' and full_name = 'Nadia New' and login_role = 'subject_teacher'), 1,
  'HR-10: and the staff record is saved, with the role noted for their future login');
select is((select count(*)::int from public.tenant_invitation where tenant_id = :'tenant_id' and email = 'nadia@audit333a-a.test'), 0, 'HR-10: nobody was invited by someone who may not invite');
set local role authenticated;
select set_config('request.jwt.claims', :'prin_claims', true);
select public.register_staff_member(p_campus_id => :'campus_id'::uuid, p_full_name => 'Omar New', p_gender => 'male', p_cnic => '35202-7777777-2',
  p_role => 'subject_teacher', p_email => 'omar@audit333a-a.test') as reg_prin \gset
select ok((:'reg_prin'::jsonb ->> 'invitation_id') is not null and not (:'reg_prin'::jsonb ->> 'login_skipped')::boolean,
  'HR-10: a principal who registers someone with an email still invites them');
select set_config('request.jwt.claims', :'hr_claims', true);
select is((public.register_staff_member(p_campus_id => :'campus_id'::uuid, p_full_name => 'Plain New', p_gender => 'male', p_cnic => '35202-7777777-3',
  p_role => 'subject_teacher') ->> 'login_skipped')::boolean, false, 'HR-10: with no email there was no login to leave out');

-- ── HR-13: what a leaver still holds ─────────────────────────────────────────
select public.initiate_staff_exit(:'s1'::uuid, 'resignation', :'today'::date - 10, :'today'::date, 'Moving to another city') as ex \gset
select is(public.staff_exit_checks(:'ex'::uuid) ->> 'loans_out', '1', 'HR-13: the exit shows one book not returned');
select is(public.staff_exit_checks(:'ex'::uuid) ->> 'fines_paisa', '2500', 'HR-13: the fine that is owed');
select is(public.staff_exit_checks(:'ex'::uuid) ->> 'timetable_periods', '2', 'HR-13: two periods on the published timetable');
select is(public.staff_exit_checks(:'ex'::uuid) -> 'class_teacher_of', '["Class 1 A"]'::jsonb, 'HR-13: and the section they are class teacher of');
select set_config('request.jwt.claims', :'t1_claims', true);
select throws_ok(format($$ select public.staff_exit_checks(%L) $$, :'ex'), '42501', 'FORBIDDEN', 'HR-13: a teacher cannot read them');

select set_config('request.jwt.claims', :'lib_claims', true);
select throws_ok(format($$ select public.clear_exit_item(%L::uuid, 'library_dues') $$, :'ex'), '55000', 'LIBRARY_NOT_CLEAR',
  'HR-13: the librarian cannot sign off library dues while a book and a fine are out');
reset role;
update public.library_loan set returned_at = now() where id = :'loan_id';
set local role authenticated;
select set_config('request.jwt.claims', :'lib_claims', true);
select throws_ok(format($$ select public.clear_exit_item(%L::uuid, 'library_dues') $$, :'ex'), '55000', 'LIBRARY_NOT_CLEAR', 'HR-13: nor with the book back and the fine still owed');
select set_config('request.jwt.claims', :'owner_claims', true);
select public.settle_library_fines(:'t1_uid'::uuid);
select set_config('request.jwt.claims', :'lib_claims', true);
select lives_ok(format($$ select public.clear_exit_item(%L::uuid, 'library_dues') $$, :'ex'), 'HR-13: with both settled the librarian signs off');

-- The other items are waived by HR so that only teaching stands in the way.
select set_config('request.jwt.claims', :'hr_claims', true);
select public.waive_exit_item(:'ex'::uuid, i.item_code, 'Not applicable to this teacher')
  from public.staff_clearance_item i where i.exit_id = :'ex'::uuid and i.item_code <> 'library_dues';
select throws_ok(format($$ select public.complete_staff_exit(%L::uuid) $$, :'ex'), '55000', 'STILL_TEACHING',
  'HR-13: the exit is not completed while the person is on the timetable and a class teacher');
select throws_ok(format($$ select public.complete_staff_exit(%L::uuid, true) $$, :'ex'), '42501', 'FORBIDDEN', 'HR-13: HR cannot decide to leave the teaching assigned');
reset role;
select is((select employment_status::text from public.staff where id = :'s1'), 'active', 'HR-13: the person is still on the staff');

-- A book borrowed after the library signed off is caught at completion.
insert into public.library_loan (tenant_id, campus_id, copy_id, borrower_id, borrower_role, issued_at, due_on, policy_snapshot)
values (:'tenant_id', :'campus_id', :'copy_id', :'t1_uid', 'teacher', now(), :'today'::date + 14, '{}'::jsonb) returning id as loan2_id \gset
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select throws_ok(format($$ select public.complete_staff_exit(%L::uuid, true) $$, :'ex'), '55000', 'LIBRARY_NOT_CLEAR', 'HR-13: a book borrowed after the sign-off stops the exit');
reset role;
update public.library_loan set returned_at = now() where id = :'loan2_id';
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select lives_ok(format($$ select public.complete_staff_exit(%L::uuid, true) $$, :'ex'), 'HR-13: the owner completes the exit and leaves the teaching assigned');
reset role;
select is((select status::text || '/' || teaching_left_assigned::text from public.staff_exit where id = :'ex'), 'completed/true', 'HR-13: which the exit records');

-- A termination is immediate, whatever the timetable says.
set local role authenticated;
select set_config('request.jwt.claims', :'hr_claims', true);
select public.initiate_staff_exit(:'s2'::uuid, 'termination', null, :'today'::date, 'Gross misconduct') as ex2 \gset
select public.waive_exit_item(:'ex2'::uuid, i.item_code, 'Terminated with immediate effect')
  from public.staff_clearance_item i where i.exit_id = :'ex2'::uuid;
select lives_ok(format($$ select public.complete_staff_exit(%L::uuid) $$, :'ex2'), 'HR-13: HR completes a termination at once');
reset role;
select is((select teaching_left_assigned from public.staff_exit where id = :'ex2'), true, 'HR-13: and the exit records that a period was left with them');

-- Someone with nothing outstanding leaves the ordinary way.
select id as s3 from public.staff where tenant_id = :'tenant_id' and full_name = 'Plain New' \gset
set local role authenticated;
select set_config('request.jwt.claims', :'hr_claims', true);
select public.initiate_staff_exit(:'s3'::uuid, 'resignation', null, :'today'::date, 'Did not join') as ex3 \gset
select is(public.staff_exit_checks(:'ex3'::uuid), '{"loans_out": 0, "fines_paisa": 0, "class_teacher_of": [], "timetable_periods": 0}'::jsonb,
  'HR-13: someone who never had a login holds nothing');
select public.waive_exit_item(:'ex3'::uuid, i.item_code, 'Never joined, nothing issued')
  from public.staff_clearance_item i where i.exit_id = :'ex3'::uuid;
select lives_ok(format($$ select public.complete_staff_exit(%L::uuid) $$, :'ex3'), 'HR-13: and HR completes their exit');
reset role;
select is((select teaching_left_assigned from public.staff_exit where id = :'ex3'), false, 'HR-13: with nothing left assigned');

-- ── HR-11: a grievance about one of the people who receive grievances ────────
set local role authenticated;
select set_config('request.jwt.claims', :'t1_claims', true);
select is((select string_agg(full_name, ', ' order by full_name) from public.staff_grievance_handlers()), 'Hina HR, Olivia Owner, Sam Admin',
  'HR-11: a staff member sees who receives grievances');
select throws_ok(format($$ select public.raise_staff_grievance('conduct', 'x', 'y', %L) $$, :'t2_uid'), '22023', 'ABOUT_INVALID',
  'HR-11: only one of those people can be named');
select public.raise_staff_grievance('conduct', 'Shouted at in the staff room', 'The HR manager shouted at me in front of colleagues.', :'hr_uid'::uuid) as g_hr \gset
select public.raise_staff_grievance('workload', 'Too many periods', 'I teach 38 periods a week.') as g_plain \gset
select is((select count(*)::int from public.staff_grievance), 2, 'HR-11: the person who raised them sees both');

select set_config('request.jwt.claims', :'hr_claims', true);
select is((select string_agg(subject, ',') from public.staff_grievance), 'Too many periods', 'HR-11: the HR manager does not see the one about them');
select throws_ok(format($$ select public.handle_staff_grievance(%L, 'dismissed', 'Nothing in it') $$, :'g_hr'), 'P0002', 'GRIEVANCE_NOT_FOUND',
  'HR-11: and cannot close it');
select set_config('request.jwt.claims', :'prin_claims', true);
select is((select count(*)::int from public.staff_grievance), 0, 'HR-11: a principal still reads none');
select set_config('request.jwt.claims', :'parent_claims', true);
select throws_ok($$ select * from public.staff_grievance_handlers() $$, '42501', 'FORBIDDEN', 'HR-11: a parent cannot list the handlers');

reset role;
select is((select count(*)::int from public.user_notification where kind = 'grievance' and user_id = :'hr_uid' and title like '%Shouted%'), 0,
  'HR-11: the HR manager was not told of the grievance about them');
select is((select string_agg(u.full_name, ', ' order by u.full_name) from public.user_notification n join public.app_user u on u.user_id = n.user_id
            where n.kind = 'grievance' and n.title like '%Shouted%'), 'Olivia Owner, Sam Admin', 'HR-11: the owner and the super admin were');
select is((select string_agg(u.full_name, ', ' order by u.full_name) from public.user_notification n join public.app_user u on u.user_id = n.user_id
            where n.kind = 'grievance' and n.title like '%Too many periods%'), 'Hina HR, Olivia Owner', 'HR-11: an ordinary grievance goes to HR and the owner, as before');

set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select lives_ok(format($$ select public.handle_staff_grievance(%L, 'resolved', 'Spoken to; apology given in writing') $$, :'g_hr'), 'HR-11: the owner handles it');

-- About the owner: the HR manager receives it, the owner does not.
select set_config('request.jwt.claims', :'t1_claims', true);
select public.raise_staff_grievance('pay', 'Salary held back', 'The owner has not paid my October salary.', :'owner_uid'::uuid) as g_owner \gset
select set_config('request.jwt.claims', :'owner_claims', true);
select is((select count(*)::int from public.staff_grievance where id = :'g_owner'), 0, 'HR-11: the owner does not see a grievance about the owner');
select set_config('request.jwt.claims', :'hr_claims', true);
select is((select count(*)::int from public.staff_grievance where id = :'g_owner'), 1, 'HR-11: the HR manager does');

-- A school where the owner is the only one who could receive it.
select set_config('request.jwt.claims', :'zteacher_claims', true);
select throws_ok(format($$ select public.raise_staff_grievance('pay', 'x', 'y', %L) $$, :'zowner_uid'), '55000', 'NO_HANDLER',
  'HR-11: a grievance nobody could receive is refused, not swallowed');
select lives_ok($$ select public.raise_staff_grievance('facilities', 'No fan in class 3', 'The fan has been broken since May.') $$,
  'HR-11: an ordinary grievance at that school goes to its owner');

-- The audit log: that it happened, not what it says.
reset role;
select is((select count(*)::int from public.audit_log where tenant_id = :'tenant_id' and table_name = 'staff_grievance' and action = 'insert'), 3,
  'HR-11: raising a grievance is in the audit log');
select is((select count(*)::int from public.audit_log where tenant_id = :'tenant_id' and table_name = 'staff_grievance' and action = 'update'
              and after ->> 'status' = 'resolved' and actor_user_id = :'owner_uid'), 1, 'HR-11: so is who closed it');
select is((select string_agg(distinct coalesce(after ->> 'description', '') || '|' || coalesce(after ->> 'subject', '') || '|' || coalesce(after ->> 'resolution', ''), ' ; ')
             from public.audit_log where tenant_id = :'tenant_id' and table_name = 'staff_grievance' and action = 'update'),
  '[redacted]|[redacted]|[redacted]', 'HR-11: its text is not');
select ok((select tenant_filter like '%about_user_id is null%' from public.tenant_export_source where table_key = 'staff_grievance'),
  'HR-11: a grievance that names a person stays out of the school''s data export');

select * from finish();
rollback;
