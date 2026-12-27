-- pgTAP tests for audit step 2.19 (UX-04): approvals_inbox() counts, per queue, what is waiting for
-- the signed-in person's decision. A number is only shown to someone who can act on it: the role,
-- the campus, "not your own request" and "whose turn is it" all follow the deciding functions.
begin;
select plan(31);

select public.provision_tenant('test-audit-219-co', 'Audit Inbox 219 Co', 'owner@audit219.test');
select id as tenant_id from public.tenant where slug = 'test-audit-219-co' \gset
select id as campus_a from public.campus where tenant_id = :'tenant_id' \gset
insert into public.campus (tenant_id, code, name) values (:'tenant_id', 'B19', 'Second Campus') returning id as campus_b \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as class1_id from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
select id as head_util from public.expense_head where tenant_id = :'tenant_id' and code = 'UTILITIES' \gset

select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as principal_uid \gset
select gen_random_uuid() as principal_b_uid \gset
select gen_random_uuid() as vp_uid \gset
select gen_random_uuid() as hr_uid \gset
select gen_random_uuid() as hod_uid \gset
select gen_random_uuid() as class_teacher_uid \gset
select gen_random_uuid() as subject_teacher_uid \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role)
select u, 'u' || n || '@audit219.test', 'x', now(), 'authenticated', 'authenticated'
  from unnest(array[:'owner_uid', :'principal_uid', :'principal_b_uid', :'vp_uid', :'hr_uid', :'hod_uid', :'class_teacher_uid', :'subject_teacher_uid']::uuid[]) with ordinality as t(u, n);
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'The Owner'),
  (:'principal_uid', :'tenant_id', 'principal', 'Principal A'),
  (:'principal_b_uid', :'tenant_id', 'principal', 'Principal B'),
  (:'vp_uid', :'tenant_id', 'vice_principal', 'Vice Principal'),
  (:'hr_uid', :'tenant_id', 'hr_manager', 'HR Manager'),
  (:'hod_uid', :'tenant_id', 'head_of_department', 'Head of Department'),
  (:'class_teacher_uid', :'tenant_id', 'class_teacher', 'Class Teacher'),
  (:'subject_teacher_uid', :'tenant_id', 'subject_teacher', 'Subject Teacher');
insert into public.user_campus (user_id, tenant_id, campus_id)
select u, :'tenant_id', :'campus_a' from unnest(array[:'principal_uid', :'vp_uid', :'hr_uid', :'hod_uid', :'class_teacher_uid', :'subject_teacher_uid']::uuid[]) as t(u);
insert into public.user_campus (user_id, tenant_id, campus_id) values (:'principal_b_uid', :'tenant_id', :'campus_b');

select json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_a', :'campus_b'), 'sub', :'owner_uid')::text as owner_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'principal', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'principal_uid')::text as principal_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'principal', 'campus_ids', json_build_array(:'campus_b'), 'sub', :'principal_b_uid')::text as principal_b_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'vice_principal', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'vp_uid')::text as vp_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'hr_manager', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'hr_uid')::text as hr_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'head_of_department', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'hod_uid')::text as hod_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'class_teacher', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'class_teacher_uid')::text as class_teacher_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'subject_teacher_uid')::text as subject_teacher_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'parent', 'sub', gen_random_uuid())::text as parent_claims \gset

-- How many items the signed-in person has waiting in one queue; null when the queue is not theirs at all.
create function pg_temp.waiting(p_queue text) returns integer language sql as $$
  select waiting from public.approvals_inbox() where queue = p_queue;
$$;

-- ── A school with nothing waiting ────────────────────────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select is((select coalesce(sum(waiting), 0)::int from public.approvals_inbox()), 0, 'a new school has nothing waiting');
select ok((select count(*) from public.approvals_inbox()) >= 15, 'the owner is told about every queue they decide, even while it is empty');
select is(pg_temp.waiting('student_leave'), 0, 'an empty queue the person decides is returned as zero');

-- ── Student leave: by campus, and only for the roles that decide it ──────────────────────────
select public.create_section(:'campus_a'::uuid, :'session_id'::uuid, :'class1_id'::uuid, 'A', 30) as section_id \gset
select public.create_student(:'campus_a'::uuid, 'Leave Kid', '2015-01-01'::date, 'male') as student_id \gset
select public.enrol_student(:'section_id'::uuid, :'student_id'::uuid) as enrolment_id \gset
reset role;
insert into public.student_leave_application (tenant_id, campus_id, session_id, enrolment_id, applied_by_user_id, applied_via, from_date, to_date, reason_category)
select :'tenant_id', c, :'session_id', :'enrolment_id', :'owner_uid', 'office', current_date + d, current_date + d, (enum_range(null::public.student_leave_category))[1]
  from (values (:'campus_a'::uuid, 1), (:'campus_a'::uuid, 2), (:'campus_b'::uuid, 3)) as v(c, d);
select id as leave_a1 from public.student_leave_application where tenant_id = :'tenant_id' and campus_id = :'campus_a' order by from_date limit 1 \gset

set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select is(pg_temp.waiting('student_leave'), 3, 'the owner sees the leave requests of every campus');
select ok((select oldest_at from public.approvals_inbox() where queue = 'student_leave') is not null, 'and since when the oldest has waited');
select set_config('request.jwt.claims', :'principal_claims', true);
select is(pg_temp.waiting('student_leave'), 2, 'a principal sees only their own campus');
select set_config('request.jwt.claims', :'principal_b_claims', true);
select is(pg_temp.waiting('student_leave'), 1, 'the principal of the other campus sees the other one');
select set_config('request.jwt.claims', :'class_teacher_claims', true);
select is(pg_temp.waiting('student_leave'), 2, 'a class teacher decides student leave and is told about it');
select is((select count(*)::int from public.approvals_inbox()), 1, 'and about nothing else: a class teacher decides no other queue');
select set_config('request.jwt.claims', :'subject_teacher_claims', true);
select is_empty($$ select * from public.approvals_inbox() $$, 'a subject teacher decides nothing and gets no rows, not zeros');
select set_config('request.jwt.claims', :'parent_claims', true);
select is_empty($$ select * from public.approvals_inbox() $$, 'a parent gets nothing');

-- A decided request leaves the count.
select set_config('request.jwt.claims', :'principal_claims', true);
select public.decide_student_leave(:'leave_a1'::uuid, true);
select is(pg_temp.waiting('student_leave'), 1, 'an approved request is no longer waiting');

-- ── Expense vouchers: the approval limit and "not your own" ──────────────────────────────────
-- The seeded bands: up to PKR 25,000 nobody, up to PKR 200,000 the Principal, above that the Owner.
-- Each voucher has its own payee: several to one payee on one day are added together and routed upwards.
select set_config('request.jwt.claims', :'owner_claims', true);
select public.submit_expense_voucher(:'campus_a'::uuid, :'head_util'::uuid, 'K-Electric', 15000000::bigint, current_date, null, 'Owner raised, principal band', null, null);
select set_config('request.jwt.claims', :'principal_claims', true);
select public.submit_expense_voucher(:'campus_a'::uuid, :'head_util'::uuid, 'Sui Gas', 15000000::bigint, current_date, null, 'Principal raised, principal band', null, null);
select public.submit_expense_voucher(:'campus_a'::uuid, :'head_util'::uuid, 'Generator Co', 30000000::bigint, current_date, null, 'Principal raised, owner band', null, null);

select is(pg_temp.waiting('expense_voucher'), 1, 'a principal is shown the voucher within their limit that someone else raised: not their own, not the one above their limit');
select set_config('request.jwt.claims', :'vp_claims', true);
select is(pg_temp.waiting('expense_voucher'), 0, 'a vice principal is shown none: all three are above their limit');
select set_config('request.jwt.claims', :'owner_claims', true);
select is(pg_temp.waiting('expense_voucher'), 3, 'the owner may decide all three, their own included');
select set_config('request.jwt.claims', :'principal_b_claims', true);
select is(pg_temp.waiting('expense_voucher'), 0, 'the principal of another campus sees none of them');

-- ── Staff leave: never your own, and with a chain only when it is your turn ──────────────────
select set_config('request.jwt.claims', :'owner_claims', true);
select public.create_staff(:'campus_a'::uuid, 'HR Manager', 'female', p_cnic => '4210112342191') as hr_staff_id \gset
select public.create_staff(:'campus_a'::uuid, 'A Teacher', 'female', p_cnic => '4210112342192') as teacher_staff_id \gset
select public.create_leave_type('CASUAL', 'Casual Leave', 10) as casual_id \gset
select public.create_leave_type('SICK', 'Sick Leave', 10) as sick_id \gset
select public.fn_grant_leave_balance(:'hr_staff_id'::uuid, :'casual_id'::uuid, 5.00);
select public.fn_grant_leave_balance(:'teacher_staff_id'::uuid, :'sick_id'::uuid, 5.00);
reset role;
update public.staff set user_id = :'hr_uid' where id = :'hr_staff_id';
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
-- Casual leave has no chain. The HR manager applies for themselves.
select public.apply_for_leave(:'hr_staff_id'::uuid, :'casual_id'::uuid, '2027-03-01'::date, '2027-03-01'::date) as hr_app_id \gset

select set_config('request.jwt.claims', :'hr_claims', true);
select is(pg_temp.waiting('staff_leave'), 0, 'the HR manager is not shown their own application');
select set_config('request.jwt.claims', :'principal_claims', true);
select is(pg_temp.waiting('staff_leave'), 1, 'the principal is');

-- Sick leave goes to the head of department first, then to the principal.
select set_config('request.jwt.claims', :'owner_claims', true);
select public.set_leave_approval_chain_step(:'campus_a'::uuid, :'sick_id'::uuid, 1::smallint, 'head_of_department', 24::smallint);
select public.set_leave_approval_chain_step(:'campus_a'::uuid, :'sick_id'::uuid, 2::smallint, 'principal', 24::smallint);
select public.apply_for_leave(:'teacher_staff_id'::uuid, :'sick_id'::uuid, '2027-03-02'::date, '2027-03-02'::date) as chain_app_id \gset

select is(pg_temp.waiting('staff_leave'), 2, 'the owner may decide at any step, so both applications count for them');
select set_config('request.jwt.claims', :'principal_claims', true);
select is(pg_temp.waiting('staff_leave'), 1, 'the principal is not shown an application that is still with the head of department');
select set_config('request.jwt.claims', :'hr_claims', true);
select is(pg_temp.waiting('staff_leave'), 0, 'nor is the HR manager, who is not in that chain');
select set_config('request.jwt.claims', :'hod_claims', true);
select public.advance_leave_approval(:'chain_app_id'::uuid, 'approved');
select set_config('request.jwt.claims', :'principal_claims', true);
select is(pg_temp.waiting('staff_leave'), 2, 'once the head of department has approved, it is the principal''s turn and it counts');

-- ── Who is told about which queue ────────────────────────────────────────────────────────────
select is(pg_temp.waiting('payroll_run'), null, 'payroll approval is the owner''s: a principal is not given that queue');
select is(pg_temp.waiting('fee_settlement'), 0, 'a principal has a step in withdrawal settlements');
select set_config('request.jwt.claims', :'hr_claims', true);
select is(
  (select array_agg(queue order by queue) from public.approvals_inbox()),
  array['staff_leave', 'staff_qualification'],
  'an HR manager is given exactly the two queues they decide'
);

-- ── The Today lists let the owner in by role, as the figures above them already did ──────────
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'sub', :'owner_uid')::text as owner_no_campus_claims \gset
select set_config('request.jwt.claims', :'owner_no_campus_claims', true);
select lives_ok(format($$ select * from public.fn_unmarked_sections(%L) $$, :'campus_a'), 'an owner whose sign-in carries no campus can still open the unmarked sections of their school');
select lives_ok(format($$ select * from public.fn_today_absentees(%L) $$, :'campus_b'), 'and the absentees, at any of its campuses');
select set_config('request.jwt.claims', :'principal_claims', true);
select throws_ok(format($$ select * from public.fn_unmarked_sections(%L) $$, :'campus_b'), '42501', 'FORBIDDEN', 'a principal is still held to their own campus');
select set_config('request.jwt.claims', json_build_object('tenant_id', gen_random_uuid(), 'app_role', 'owner', 'sub', gen_random_uuid())::text, true);
select throws_ok(format($$ select * from public.fn_unmarked_sections(%L) $$, :'campus_a'), '42501', 'FORBIDDEN', 'the owner of another school is refused');

-- ── It is not open to people who are not signed in ───────────────────────────────────────────
reset role;
select ok(not has_function_privilege('anon', 'public.approvals_inbox()', 'execute'), 'someone who is not signed in cannot call it');
select ok(
  (select not p.prosecdef from pg_proc p where p.oid = 'public.approvals_inbox()'::regprocedure),
  'it runs with the caller''s own rights, so row-level security still decides what it can see'
);

select * from finish();
rollback;
