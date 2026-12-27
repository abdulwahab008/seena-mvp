-- A Transfer Certificate for a student who was withdrawn first, and for a
-- promoted student who has two active enrolments
-- (20270122030000_audit_tc_after_withdrawal.sql).
--
-- Cast, all in Class 5 A of this year unless said otherwise:
--   W  withdrawn, then asks for the certificate.
--   P  promoted: also has next year's Class 6 row. Certificate issued while enrolled.
--   Q  promoted like P, then withdrawn. The certificate belongs on Class 5,
--      the class Q actually left from, not on the Class 6 row made ahead.
--   S  enrolled; one of S's rows is 'left' although S is on the roll.
begin;
select plan(41);

select public.provision_tenant('test-tc-withdrawn', 'TC After Withdrawal Co', 'owner@tcwithdrawn.test');
select id as tenant_id from public.tenant where slug = 'test-tc-withdrawn' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session0_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as class5_id from public.class_level where tenant_id = :'tenant_id' and code = '5' \gset
select id as class6_id from public.class_level where tenant_id = :'tenant_id' and code = '6' \gset

select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as teacher_uid \gset
insert into auth.users (id, email, aud, role, encrypted_password, email_confirmed_at) values
  (:'owner_uid', 'o@tcwithdrawn.test', 'authenticated', 'authenticated', 'x', now()),
  (:'teacher_uid', 't@tcwithdrawn.test', 'authenticated', 'authenticated', 'x', now());
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Owner'),
  (:'teacher_uid', :'tenant_id', 'class_teacher', 'Teacher');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'owner_uid', 'tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);

select public.create_academic_session(:'campus_id'::uuid, 'next-year', (current_date + interval '1 year')::date, (current_date + interval '2 years' - interval '1 day')::date) as next_id \gset
select public.create_section(:'campus_id'::uuid, :'session0_id'::uuid, :'class5_id'::uuid, 'A', 40) as s5 \gset
select public.create_section(:'campus_id'::uuid, :'next_id'::uuid, :'class6_id'::uuid, 'A', 40) as s6_next \gset

select public.create_student(:'campus_id'::uuid, 'Wajid Withdrawn', '2015-01-01'::date, 'male') as w \gset
select public.create_student(:'campus_id'::uuid, 'Parveen Promoted', '2015-02-02'::date, 'female') as p \gset
select public.create_student(:'campus_id'::uuid, 'Qasim Both', '2015-03-03'::date, 'male') as q \gset
select public.create_student(:'campus_id'::uuid, 'Sana Stays', '2015-04-04'::date, 'female') as s \gset

select public.enrol_student(:'s5'::uuid, :'w'::uuid) as w_e \gset
select public.enrol_student(:'s5'::uuid, :'p'::uuid) as p_e \gset
select public.enrol_student(:'s6_next'::uuid, :'p'::uuid) as p_next \gset
select public.enrol_student(:'s5'::uuid, :'q'::uuid) as q_e \gset
select public.enrol_student(:'s6_next'::uuid, :'q'::uuid) as q_next \gset
select public.enrol_student(:'s5'::uuid, :'s'::uuid) as s_e \gset

select public.create_certificate_template(
  'transfer'::public.certificate_type,
  'School Leaving Certificate',
  '<p>{{student.name_en}} s/o {{student.father_name_en}}, GR {{student.gr_number}}, born {{student.dob}} '
  || '({{student.dob_words}}), of {{enrolment.class_name}}, left this school on {{enrolment.left_on}} '
  || 'with conduct {{transfer.conduct}} for reason {{transfer.reason}}. '
  || 'Serial {{issue.serial_no}}, issued {{issue.date}}.</p>',
  null, 'en'::public.certificate_language, 'A4'::public.certificate_page_size, :'campus_id'::uuid
) as tpl \gset
select public.activate_certificate_template(:'tpl'::uuid) as _a \gset

reset role;
-- enrol_student() stamps joined_on = today; the leaving dates below are in the past.
update public.enrolment set joined_on = current_date - 200 where tenant_id = :'tenant_id' and session_id = :'session0_id';
update public.enrolment set joined_on = current_date - 20 where tenant_id = :'tenant_id' and session_id = :'next_id';
-- S is on the roll, but one row of hers is 'left' (as the older tests model "never held").
update public.enrolment set status = 'left', left_on = current_date - 30 where id = :'s_e';

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'owner_uid', 'tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);

select (current_date - 12)::text as w_left \gset
select (current_date - 8)::text as q_left \gset
select (current_date - 5)::text as p_left \gset
select public.withdraw_student(:'w'::uuid, :'w_left'::date, 'relocation'::public.status_reason_code, 'Family moved');
select public.withdraw_student(:'q'::uuid, :'q_left'::date, 'transfer_out'::public.status_reason_code, null);

-- ── Which row a withdrawn student left from ─────────────────────────────────
select is(app.fn_withdrawn_enrolment_id(:'w'::uuid), :'w_e'::uuid, 'the withdrawn student''s only row is the one they left from');
select is(app.fn_withdrawn_enrolment_id(:'q'::uuid), :'q_e'::uuid, 'withdrawn with next year''s row already made: the class they left from is this year''s');
select is(app.fn_withdrawn_enrolment_id(:'s'::uuid), null::uuid, 'a student who is on the roll has no such row, whatever one of her rows says');
select is(app.fn_withdrawn_enrolment_id(:'p'::uuid), null::uuid, 'nor has an enrolled student');
select is(
  (select array_agg(e.id order by e.id) from public.enrolment e where e.tenant_id = :'tenant_id' and e.is_withdrawn_from),
  (select array_agg(x order by x) from unnest(array[:'w_e'::uuid, :'q_e'::uuid]) x),
  'the list filter the certificate screen uses names exactly those two rows'
);

-- ── W: withdrawn, then the certificate ──────────────────────────────────────
select public.issue_transfer_certificate(:'w_e'::uuid, current_date, 'Family moved', 'Good')::text as w_tc \gset
select is((:'w_tc'::jsonb ->> 'after_withdrawal')::boolean, true, 'a withdrawn student is issued a Transfer Certificate');
select is((:'w_tc'::jsonb ->> 'leaving_date'), :'w_left', 'it carries the leaving date of the withdrawal, not the date passed in');
select is(
  :'w_tc'::jsonb -> 'payload_snapshot' -> 'values' ->> 'enrolment.left_on',
  to_char(:'w_left'::date, 'DD-MM-YYYY'),
  'and that is the date printed on it'
);
select is(:'w_tc'::jsonb -> 'payload_snapshot' -> 'values' ->> 'enrolment.class_name', 'Class 5', 'for the class they left from');
select results_eq(
  format($$ select status::text, left_on, tc_issued_at is not null, tc_certificate_issue_id from public.enrolment where id = %L $$, :'w_e'),
  format($$ values ('left', %L::date, true, %L::uuid) $$, :'w_left', (:'w_tc'::jsonb ->> 'issue_id')),
  'the withdrawal stays as it was; the enrolment now points at the certificate'
);
select is((select status::text from public.student where id = :'w'), 'left', 'and the student is still withdrawn');
select throws_ok(
  format($$ select public.issue_transfer_certificate(%L, current_date) $$, :'w_e'),
  '23505', null, 'one original: a second certificate for the same enrolment is refused'
);

-- Cancelling it leaves the withdrawal alone, and a corrected one can follow.
select public.revoke_certificate((:'w_tc'::jsonb ->> 'issue_id')::uuid, 'Wrong conduct printed') as _r \gset
select results_eq(
  format($$ select status::text, left_on, tc_issued_at, tc_certificate_issue_id from public.enrolment where id = %L $$, :'w_e'),
  format($$ values ('left', %L::date, null::timestamptz, null::uuid) $$, :'w_left'),
  'cancelling the certificate does not put a withdrawn student back on the roll'
);
select is((select status::text from public.student where id = :'w'), 'left', 'the student is still withdrawn after the cancellation');
select lives_ok(
  format($$ select public.issue_transfer_certificate(%L, current_date, 'Family moved', 'Very good') $$, :'w_e'),
  'the corrected certificate can be issued'
);

-- ── Q: the certificate goes on the class Q left from, and nowhere else ──────
select throws_ok(
  format($$ select public.issue_transfer_certificate(%L, current_date) $$, :'q_next'),
  '55000', 'ENROLMENT_NOT_ACTIVE', 'next year''s row, made ahead and never attended, cannot carry the certificate'
);
select public.issue_transfer_certificate(:'q_e'::uuid, null, null, 'Good')::text as q_tc \gset
select is((:'q_tc'::jsonb ->> 'leaving_date'), :'q_left', 'Q''s certificate needs no date at all: the withdrawal has it');
select is(:'q_tc'::jsonb -> 'payload_snapshot' -> 'values' ->> 'enrolment.class_name', 'Class 5', 'and names Class 5');
-- Voiding (a print that failed) behaves like cancelling.
select public.void_certificate_issue((:'q_tc'::jsonb ->> 'issue_id')::uuid, 'RENDER_FAILED') as _v \gset
select results_eq(
  format($$ select status::text, left_on, tc_issued_at from public.enrolment where id = %L $$, :'q_e'),
  format($$ values ('left', %L::date, null::timestamptz) $$, :'q_left'),
  'voiding a certificate issued after a withdrawal also leaves the withdrawal alone'
);

-- ── S: a 'left' row of somebody who is on the roll is still refused ─────────
select throws_ok(
  format($$ select public.issue_transfer_certificate(%L, current_date) $$, :'s_e'),
  '55000', 'ENROLMENT_NOT_ACTIVE', 'a row that is not active, of a student who was not withdrawn, is refused as before'
);

-- ── P: enrolled, with two active rows ───────────────────────────────────────
select is(app.fn_current_enrolment_id(:'p'::uuid), :'p_e'::uuid, 'before: P''s current class is this year''s');
select public.issue_transfer_certificate(:'p_e'::uuid, :'p_left'::date, 'Moving city', 'Good')::text as p_tc \gset
select is((:'p_tc'::jsonb ->> 'after_withdrawal')::boolean, false, 'an enrolled student is issued the certificate as before');
select is((:'p_tc'::jsonb ->> 'leaving_date'), :'p_left', 'with the leaving date that was given');
select results_eq(
  format($$ select status::text, left_on from public.enrolment where id = %L $$, :'p_e'),
  format($$ values ('transferred', %L::date) $$, :'p_left'),
  'the row it was issued on is transferred from the leaving date'
);
select results_eq(
  format($$ select status::text, left_on from public.enrolment where id = %L $$, :'p_next'),
  format($$ values ('left', %L::date) $$, (current_date - 5)::text),
  'next year''s row is closed with it'
);
select is(app.fn_current_enrolment_id(:'p'::uuid), null::uuid, 'so P is in no class any more (next year''s row used to become the current one)');
select is(
  (select count(*)::int from public.enrolment e where e.student_id = :'p' and e.is_current),
  0,
  'and appears on no current class list'
);

-- A leaving date before the other row began: that row is closed on its own first day.
select public.void_certificate_issue((:'p_tc'::jsonb ->> 'issue_id')::uuid, 'RENDER_FAILED') as _pv \gset
select results_eq(
  format($$ select id, status::text, left_on, tc_issued_at from public.enrolment where student_id = %L order by joined_on $$, :'p'),
  format($$ values (%L::uuid, 'active', null::date, null::timestamptz), (%L::uuid, 'active', null::date, null::timestamptz) $$, :'p_e', :'p_next'),
  'voiding it (a print that failed) enrols P again in both rows'
);
select (current_date - 60)::text as p_early \gset
select public.issue_transfer_certificate(:'p_e'::uuid, :'p_early'::date, 'Moving city', 'Good')::text as p_tc2 \gset
select results_eq(
  format($$ select status::text, left_on from public.enrolment where id = %L $$, :'p_next'),
  format($$ values ('left', %L::date) $$, (current_date - 20)::text),
  'a row that began after the leaving date is closed on the day it began, never before it'
);

-- Cancelling puts back exactly what issuing changed.
select public.revoke_certificate((:'p_tc2'::jsonb ->> 'issue_id')::uuid, 'Issued to the wrong student') as _r2 \gset
select results_eq(
  format($$ select id, status::text, left_on, tc_issued_at from public.enrolment where student_id = %L order by joined_on $$, :'p'),
  format($$ values (%L::uuid, 'active', null::date, null::timestamptz), (%L::uuid, 'active', null::date, null::timestamptz) $$, :'p_e', :'p_next'),
  'cancelling it enrols P again in both rows'
);
select is(app.fn_current_enrolment_id(:'p'::uuid), :'p_e'::uuid, 'and P is back in this year''s class');

-- A student who is withdrawn after the certificate was issued is not put back by a cancellation.
select public.issue_transfer_certificate(:'p_e'::uuid, :'p_left'::date, 'Moving city', 'Good')::text as p_tc3 \gset
select public.withdraw_student(:'p'::uuid, :'p_left'::date, 'relocation'::public.status_reason_code, null);
select public.void_certificate_issue((:'p_tc3'::jsonb ->> 'issue_id')::uuid, 'RENDER_FAILED') as _v2 \gset
select results_eq(
  format($$ select id, status::text, left_on, tc_issued_at from public.enrolment where student_id = %L order by joined_on $$, :'p'),
  format($$ values (%L::uuid, 'left', %L::date, null::timestamptz), (%L::uuid, 'left', %L::date, null::timestamptz) $$, :'p_e', :'p_left', :'p_next', :'p_left'),
  'a student withdrawn after the certificate is not enrolled again when it is cancelled'
);

-- ── Who may ─────────────────────────────────────────────────────────────────
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'teacher_uid', 'tenant_id', :'tenant_id', 'app_role', 'class_teacher', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select throws_ok(
  format($$ select public.issue_transfer_certificate(%L, current_date) $$, :'q_e'),
  '42501', 'FORBIDDEN', 'a teacher still cannot issue one, for a withdrawn student either'
);
select throws_ok(
  format($$ select app.fn_undo_transfer_certificate(%L, %L) $$, (:'q_tc'::jsonb ->> 'issue_id'), :'q_e'),
  '42501', null, 'the step that puts an enrolment back cannot be called on its own'
);

-- Another school asks about this school's student: nothing.
reset role;
select public.provision_tenant('test-tc-withdrawn-b', 'Other Co', 'owner@tcother.test');
select id as tenant_b from public.tenant where slug = 'test-tc-withdrawn-b' \gset
select id as campus_b from public.campus where tenant_id = :'tenant_b' \gset
select gen_random_uuid() as owner_b \gset
insert into auth.users (id, email, aud, role, encrypted_password, email_confirmed_at) values (:'owner_b', 'o@tcother.test', 'authenticated', 'authenticated', 'x', now());
insert into public.app_user (user_id, tenant_id, app_role, full_name) values (:'owner_b', :'tenant_b', 'owner', 'Other Owner');
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'owner_b', 'tenant_id', :'tenant_b', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_b'))::text, true);
select is(app.fn_withdrawn_enrolment_id(:'q'::uuid), null::uuid, 'another school is not told which class a student left from');
select throws_ok(
  format($$ select public.issue_transfer_certificate(%L, current_date) $$, :'q_e'),
  'P0002', 'ENROLMENT_NOT_FOUND', 'and cannot issue a certificate for them'
);

-- ── Grants ──────────────────────────────────────────────────────────────────
reset role;
select is(has_function_privilege('anon', 'public.issue_transfer_certificate(uuid, date, text, text, text, public.certificate_language, text)', 'execute'), false, 'anon cannot issue');
select is(has_function_privilege('anon', 'app.fn_withdrawn_enrolment_id(uuid)', 'execute'), false, 'anon cannot ask which class a student left from');
select is(has_function_privilege('authenticated', 'app.fn_undo_transfer_certificate(uuid, uuid)', 'execute'), false, 'signed-in users cannot call the undo step');
select is(has_function_privilege('anon', 'public.is_withdrawn_from(public.enrolment)', 'execute'), false, 'anon cannot use the list filter');
select is(
  (select prosecdef from pg_proc where oid = 'app.fn_undo_transfer_certificate(uuid, uuid)'::regprocedure),
  false,
  'the undo step runs with the rights of the function that calls it'
);

select * from finish();
rollback;
