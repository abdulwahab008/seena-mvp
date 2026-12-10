-- pgTAP tests for audit step 1.18 (admissions):
--   ACAD-06  a principal can finish a walk-in admission, record the admission fee and enrol;
--   ACAD-13  an application can be rejected or withdrawn, which frees what it was holding;
--   ACAD-14  the Walk-in Desk records the documents it saw, not all of them, and the father's name.
begin;
select plan(54);

select public.provision_tenant('test-audit-118-co', 'Audit Admissions 118 Co', 'owner@audit118.test');
select id as tenant_id from public.tenant where slug = 'test-audit-118-co' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as class1_id from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
select ordinal as class1_ord from public.class_level where id = :'class1_id' \gset
select id as class2_id from public.class_level where tenant_id = :'tenant_id' and code = '2' \gset

select gen_random_uuid() as principal_id \gset
select gen_random_uuid() as officer_id \gset
select gen_random_uuid() as teacher_id \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role) values
  (:'principal_id', 'principal@audit118.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'officer_id', 'officer@audit118.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'teacher_id', 'teacher@audit118.test', 'x', now(), 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'principal_id', :'tenant_id', 'principal', 'The Principal'),
  (:'officer_id', :'tenant_id', 'admissions_officer', 'Front Desk'),
  (:'teacher_id', :'tenant_id', 'class_teacher', 'A Teacher');
insert into public.user_campus (user_id, tenant_id, campus_id) values
  (:'principal_id', :'tenant_id', :'campus_id'), (:'officer_id', :'tenant_id', :'campus_id'), (:'teacher_id', :'tenant_id', :'campus_id');

select json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text as owner_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'principal', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'principal_id')::text as principal_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'admissions_officer', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'officer_id')::text as officer_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'class_teacher', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'teacher_id')::text as teacher_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'admissions_officer', 'campus_ids', json_build_array(), 'sub', :'officer_id')::text as elsewhere_claims \gset

set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.create_section(p_campus_id => :'campus_id', p_session_id => :'session_id', p_class_level_id => :'class1_id', p_name => 'A', p_capacity => 30) as section_id \gset
-- Class 2 has a single seat, to watch it being held and released.
select public.create_section(p_campus_id => :'campus_id', p_session_id => :'session_id', p_class_level_id => :'class2_id', p_name => 'A', p_capacity => 1) as section2_id \gset
-- Class 1 asks for the B-Form and a photo; the medical certificate is optional.
select public.set_document_requirement(:'campus_id'::uuid, :class1_ord::smallint, :class1_ord::smallint, 'b_form'::public.document_type, true);
select public.set_document_requirement(:'campus_id'::uuid, :class1_ord::smallint, :class1_ord::smallint, 'passport_photo'::public.document_type, true);
select public.set_document_requirement(:'campus_id'::uuid, :class1_ord::smallint, :class1_ord::smallint, 'medical_certificate'::public.document_type, false);

-- Helper: a submitted application for a new child, in the given class.
create function pg_temp.new_application(p_child text, p_phone text, p_class uuid)
returns uuid language plpgsql as $$
declare
  v_campus uuid; v_session uuid; v_enquiry uuid;
begin
  select id into v_campus from public.campus where tenant_id = app.auth_tenant_id() limit 1;
  select id into v_session from public.academic_session where tenant_id = app.auth_tenant_id() limit 1;
  v_enquiry := public.create_enquiry(p_campus_id => v_campus, p_session_id => v_session, p_child_name => p_child, p_dob => '2019-05-05'::date,
    p_class_applied_id => p_class, p_parent_name => 'Nadia Parent', p_phone => p_phone, p_whatsapp_opt_in => false, p_source => 'walk_in'::public.enquiry_source);
  return public.fn_submit_application(v_enquiry);
end;
$$;

-- ══ ACAD-06: the principal can finish an admission ═══════════════════════════════════════════
select set_config('request.jwt.claims', :'principal_claims', true);
select lives_ok(
  format($$ select public.fn_quick_admission(%L, %L, 'Principal Walk In', '2019-02-02', 'female', %L, %L, 'Parent P', '+923335558001', 3000, 'bank_challan') $$,
         :'campus_id', :'session_id', :'class1_id', :'section_id'),
  'ACAD-06: a principal completes a walk-in admission (it used to fail at the last step)'
);
select is((select count(*)::int from public.student where name_en = 'Principal Walk In'), 1, 'ACAD-06: and the student exists');

-- The pipeline as a principal: application, documents, offer, acceptance, fee, enrolment.
select pg_temp.new_application('Pipeline Child', '03005558002', :'class1_id'::uuid) as p_app \gset
select public.set_document_submission(:'p_app'::uuid, 'b_form'::public.document_type, 'verified'::public.doc_status);
select public.set_document_submission(:'p_app'::uuid, 'passport_photo'::public.document_type, 'verified'::public.doc_status);
select public.fn_issue_offer(:'p_app'::uuid, 2000) as p_offer \gset
select public.fn_respond_to_offer(:'p_offer'::uuid, 'accepted'::public.offer_status);
select lives_ok(
  format($$ select public.record_admission_fee_payment(%L, 200000, 'online') $$, :'p_offer'),
  'ACAD-06: a principal records the admission fee'
);
select id as p_payment from public.admission_fee_payment where offer_id = :'p_offer'::uuid \gset
select lives_ok(
  format($$ select public.fn_enrol_from_offer(%L, 'male'::public.gender, p_payment_id => %L, p_section_id => %L, p_guardian_relationship => 'legal_guardian') $$,
         :'p_offer', :'p_payment', :'section_id'),
  'ACAD-06: a principal enrols from an accepted offer'
);
reset role;
select is(
  (select sg.relationship::text from public.student_guardian sg join public.student s on s.id = sg.student_id where s.name_en = 'Pipeline Child'),
  'legal_guardian',
  'ACAD-14: enrolling from an offer links the guardian with the relationship the desk gave'
);
select is((select status::text from public.admission_application where id = :'p_app'::uuid), 'enrolled', 'the application is enrolled');

-- A cheque still waits for the accountant: the principal cannot reconcile it.
set local role authenticated;
select set_config('request.jwt.claims', :'principal_claims', true);
select pg_temp.new_application('Cheque Child', '03005558003', :'class2_id'::uuid) as c_app \gset
select public.fn_issue_offer(:'c_app'::uuid, 2000) as c_offer \gset
select public.fn_respond_to_offer(:'c_offer'::uuid, 'accepted'::public.offer_status);
select public.record_admission_fee_payment(:'c_offer'::uuid, 200000, 'cheque', 'CHQ-118') as c_payment \gset
select throws_ok(
  format($$ select public.reconcile_admission_fee_payment(%L) $$, :'c_payment'),
  '42501', 'FORBIDDEN', 'reconciling a cheque stays with the owner and the accountant'
);

-- A teacher is still refused everywhere.
select set_config('request.jwt.claims', :'teacher_claims', true);
select throws_ok(
  format($$ select public.record_admission_fee_payment(%L, 100, 'online') $$, :'c_offer'),
  '42501', 'FORBIDDEN', 'a teacher cannot record an admission fee'
);
select throws_ok(
  format($$ select public.fn_enrol_from_offer(%L, 'male'::public.gender, p_payment_id => %L, p_section_id => %L) $$, :'c_offer', :'c_payment', :'section2_id'),
  '42501', 'FORBIDDEN', 'a teacher cannot enrol from an offer'
);
select throws_ok(
  format($$ select public.withdraw_application(%L, 'not allowed') $$, :'c_app'),
  '42501', 'FORBIDDEN', 'a teacher cannot withdraw an application'
);
select throws_ok(
  format($$ select public.reject_application(%L, 'not allowed') $$, :'c_app'),
  '42501', 'FORBIDDEN', 'a teacher cannot reject an application'
);

-- ══ ACAD-13: withdrawing after acceptance, with a fee already received ═══════════════════════
select set_config('request.jwt.claims', :'officer_claims', true);
select is(public.available_seats(:'class2_id'::uuid, :'session_id'::uuid, :'campus_id'::uuid), 0, 'the accepted offer holds the only seat in class 2');
-- A second family queues for that seat.
select pg_temp.new_application('Waiting Child', '03005558004', :'class2_id'::uuid) as w_app \gset
select public.join_waitlist(:'w_app'::uuid) as w_entry \gset

select throws_ok(
  format($$ select public.reject_application(%L, 'Changed our mind') $$, :'c_app'),
  '55000', 'OFFER_ALREADY_MADE', 'ACAD-13: an application with an offer cannot be rejected, only withdrawn'
);
select throws_ok(
  format($$ select public.withdraw_application(%L, ' ') $$, :'c_app'),
  '23514', 'REASON_REQUIRED', 'ACAD-13: withdrawing needs a reason'
);
select set_config('request.jwt.claims', :'elsewhere_claims', true);
select throws_ok(
  format($$ select public.withdraw_application(%L, 'Family moved to Lahore') $$, :'c_app'),
  '42501', 'FORBIDDEN', 'ACAD-13: an officer of another campus cannot withdraw it'
);
select set_config('request.jwt.claims', :'officer_claims', true);
select public.withdraw_application(:'c_app'::uuid, '  Family moved to Lahore ') as c_closed \gset
select is(:'c_closed'::jsonb ->> 'status', 'withdrawn', 'ACAD-13: an accepted application can be withdrawn');
select is((:'c_closed'::jsonb ->> 'fee_received_paisa')::bigint, 200000::bigint, 'ACAD-13: the fee already received is reported back to the desk');
select is((:'c_closed'::jsonb ->> 'offer_closed')::boolean, true, 'ACAD-13: and the caller is told the offer was closed');
reset role;
select is(
  (select status::text || '|' || close_reason || '|' || (closed_by = :'officer_id'::uuid)::text || '|' || (closed_at is not null)::text
     from public.admission_application where id = :'c_app'::uuid),
  'withdrawn|Family moved to Lahore|true|true',
  'ACAD-13: the application records who withdrew it, when and why'
);
select is((select status::text from public.admission_offer where id = :'c_offer'::uuid), 'declined', 'ACAD-13: its accepted offer is closed');
select is((select count(*)::int from public.admission_fee_payment where id = :'c_payment'::uuid and consumed_by_enrolment_id is null), 1,
  'ACAD-13: the payment that was received stays on record, untouched');
select is((select status::text from public.admission_waitlist where id = :'w_entry'::uuid), 'offer_pending',
  'ACAD-13: the freed seat goes to the next family on the waitlist');

set local role authenticated;
select set_config('request.jwt.claims', :'officer_claims', true);
select throws_ok(
  format($$ select public.withdraw_application(%L, 'Again') $$, :'c_app'),
  '55000', 'APPLICATION_ALREADY_CLOSED', 'ACAD-13: a closed application cannot be closed twice'
);
select throws_ok(
  format($$ select public.fn_issue_offer(%L, 2000) $$, :'c_app'),
  '55000', 'APPLICATION_CLOSED', 'ACAD-13: a withdrawn application cannot be given an offer'
);

-- The promoted family withdraws too: their hold on the seat is released.
select is(public.available_seats(:'class2_id'::uuid, :'session_id'::uuid, :'campus_id'::uuid), 0, 'the promoted applicant holds the seat');
select public.withdraw_application(:'w_app'::uuid, 'Chose another school');
select is(public.available_seats(:'class2_id'::uuid, :'session_id'::uuid, :'campus_id'::uuid), 1, 'ACAD-13: withdrawing a promoted applicant frees the seat');
reset role;
select is(
  (select status::text || '|' || removal_reason from public.admission_waitlist where id = :'w_entry'::uuid),
  'withdrawn|Application withdrawn',
  'ACAD-13: and takes them off the waitlist'
);

-- ══ ACAD-13: rejecting before an offer ═══════════════════════════════════════════════════════
set local role authenticated;
select set_config('request.jwt.claims', :'officer_claims', true);
select pg_temp.new_application('Rejected Child', '03005558005', :'class2_id'::uuid) as r_app \gset
-- An interview to come and a test seat, both of which must be called off.
select public.book_interview(:'r_app'::uuid, :'principal_id'::uuid, now() + interval '3 days', now() + interval '3 days 30 minutes') as r_interview \gset
select public.create_test_sitting(:'campus_id'::uuid, :'session_id'::uuid, :'class2_id'::uuid, now() + interval '5 days', 10) as r_sitting \gset
select public.fn_allocate_test_seat(:'r_sitting'::uuid, :'r_app'::uuid);

select throws_ok(
  format($$ select public.fn_submit_application(public.create_enquiry(p_campus_id => %L, p_session_id => %L, p_child_name => 'Rejected Child', p_dob => '2019-05-05'::date,
    p_class_applied_id => %L, p_parent_name => 'Nadia Parent', p_phone => '03005558005', p_whatsapp_opt_in => false, p_source => 'walk_in'::public.enquiry_source)) $$,
    :'campus_id', :'session_id', :'class2_id'),
  '23505', 'DUPLICATE_APPLICATION', 'an open application blocks a second one for the same child'
);
select public.reject_application(:'r_app'::uuid, 'Over the age limit for class 2') as r_closed \gset
select is(:'r_closed'::jsonb ->> 'status', 'rejected', 'ACAD-13: a submitted application can be rejected');
select is((:'r_closed'::jsonb ->> 'fee_received_paisa')::bigint, 0::bigint, 'no fee had been received');
reset role;
select is(
  (select status::text || '|' || close_reason from public.admission_application where id = :'r_app'::uuid),
  'rejected|Over the age limit for class 2', 'ACAD-13: the reason for the rejection is kept'
);
select is((select status::text from public.admission_interview where id = :'r_interview'::uuid), 'cancelled', 'ACAD-13: the interview still to come is cancelled');
select is(
  (select cancelled_reason from public.admission_test_candidate where application_id = :'r_app'::uuid and cancelled_at is not null),
  'Application rejected', 'ACAD-13: the test seat is given up'
);

set local role authenticated;
select set_config('request.jwt.claims', :'officer_claims', true);
select lives_ok(
  format($$ select pg_temp.new_application('Rejected Child', '03005558005', %L) $$, :'class2_id'),
  'ACAD-13: after a rejection the family can apply again'
);
select id as r_app2 from public.admission_application
 where status = 'submitted' and enquiry_id in (select id from public.admission_enquiry where child_name = 'Rejected Child') \gset
select public.withdraw_application(:'r_app2'::uuid, 'Parent asked to cancel');
select lives_ok(
  format($$ select pg_temp.new_application('Rejected Child', '03005558005', %L) $$, :'class2_id'),
  'ACAD-13: and after a withdrawal too'
);
select throws_ok(
  format($$ select public.withdraw_application(%L, 'Too late') $$, :'p_app'),
  '55000', 'APPLICATION_ALREADY_ENROLLED', 'ACAD-13: an enrolled child is withdrawn from the school, not from admissions'
);
select throws_ok(
  format($$ select public.reject_application(%L, 'No such application') $$, gen_random_uuid()),
  'P0002', 'APPLICATION_NOT_FOUND', 'an unknown application is reported as not found'
);
reset role;
select is(has_function_privilege('anon', 'public.reject_application(uuid, text)', 'execute'), false, 'a visitor cannot call reject_application');
select is(has_function_privilege('anon', 'public.withdraw_application(uuid, text)', 'execute'), false, 'a visitor cannot call withdraw_application');
select is(has_function_privilege('authenticated', 'app.fn_close_application(uuid, public.application_status, text)', 'execute'), false,
  'the shared body is reached only through the two public functions');

-- ══ ACAD-14: the Walk-in Desk records what it saw ════════════════════════════════════════════
set local role authenticated;
select set_config('request.jwt.claims', :'officer_claims', true);
-- The mother brought the child with the B-Form only; the photo is promised in ten days.
select public.fn_quick_admission(:'campus_id'::uuid, :'session_id'::uuid, 'Seen Docs Child', '2019-03-15', 'male', :'class1_id'::uuid, :'section_id'::uuid,
       'Sadia Bibi', '+923335558006', 0, 'cash', null, null, 'Tariq Mehmood',
       p_guardian_relationship => 'mother', p_documents_seen => array['b_form']::public.document_type[], p_documents_due => current_date + 10) as seen \gset
select is((:'seen'::jsonb ->> 'documents_promised')::int, 1, 'ACAD-14: the desk is told one document is still to come');
select is((:'seen'::jsonb ->> 'documents_due')::date, current_date + 10, 'ACAD-14: and by when');
reset role;
select (:'seen'::jsonb ->> 'application_id')::uuid as seen_app \gset
select (:'seen'::jsonb ->> 'student_id')::uuid as seen_student \gset
select is(
  (select string_agg(doc_type::text || '=' || status::text, ',' order by doc_type::text) from public.admission_document_submission where application_id = :'seen_app'::uuid),
  'b_form=verified,passport_photo=promised',
  'ACAD-14: the document that was seen is verified, the mandatory one that was not is promised, the optional one is left alone'
);
select is(
  (select promised_deadline from public.admission_document_submission where application_id = :'seen_app'::uuid and doc_type = 'passport_photo'),
  current_date + 10, 'ACAD-14: the promise carries its date'
);
select is(
  (select count(*)::int from public.admission_followup where enquiry_id = (:'seen'::jsonb ->> 'enquiry_id')::uuid and completed_at is null
      and (due_at at time zone 'Asia/Karachi')::date = current_date + 10),
  1, 'ACAD-14: a follow-up call is in the diary for that date'
);
select is((select father_name_en from public.student where id = :'seen_student'::uuid), 'Tariq Mehmood', 'ACAD-14: the father''s name is on the student');
select is(
  (select sg.relationship::text from public.student_guardian sg where sg.student_id = :'seen_student'::uuid and sg.is_primary),
  'mother', 'ACAD-14: the parent at the desk is linked as the mother she is'
);

-- The father brought the child and every document.
set local role authenticated;
select set_config('request.jwt.claims', :'officer_claims', true);
select public.fn_quick_admission(:'campus_id'::uuid, :'session_id'::uuid, 'Father Child', '2019-04-01', 'female', :'class1_id'::uuid, :'section_id'::uuid,
       'Rashid Ali', '+923335558007', 0, 'cash',
       p_guardian_relationship => 'father', p_documents_seen => array['b_form', 'passport_photo', 'medical_certificate']::public.document_type[]) as father \gset
select is((:'father'::jsonb ->> 'documents_promised')::int, 0, 'ACAD-14: nothing is outstanding when everything was seen');
reset role;
select is((select father_name_en from public.student where id = (:'father'::jsonb ->> 'student_id')::uuid), 'Rashid Ali',
  'ACAD-14: when the parent is the father his name is the father''s name');
select is(
  (select string_agg(doc_type::text || '=' || status::text, ',' order by doc_type::text) from public.admission_document_submission
    where application_id = (:'father'::jsonb ->> 'application_id')::uuid),
  'b_form=verified,medical_certificate=verified,passport_photo=verified',
  'ACAD-14: an optional document that was seen is recorded too'
);
select is((select count(*)::int from public.admission_followup where enquiry_id = (:'father'::jsonb ->> 'enquiry_id')::uuid), 0,
  'ACAD-14: no follow-up when nothing is outstanding');

-- A caller that says nothing about documents no longer gets them marked verified.
set local role authenticated;
select set_config('request.jwt.claims', :'officer_claims', true);
select public.fn_quick_admission(:'campus_id'::uuid, :'session_id'::uuid, 'Silent Child', '2019-06-01', 'male', :'class1_id'::uuid, :'section_id'::uuid,
       'Parent S', '+923335558008', 0, 'cash') as silent \gset
select throws_ok(
  format($$ select public.fn_quick_admission(%L, %L, 'Late Docs Child', '2019-06-02', 'male', %L, %L, 'Parent L', '+923335558009', 0, 'cash', p_documents_due => current_date + 31) $$,
         :'campus_id', :'session_id', :'class1_id', :'section_id'),
  '23514', 'DOCUMENTS_DUE_OUT_OF_RANGE', 'ACAD-14: documents cannot be promised more than 30 days out'
);
reset role;
select is(
  (select count(*)::int from public.admission_document_submission where application_id = (:'silent'::jsonb ->> 'application_id')::uuid and status = 'verified'),
  0, 'ACAD-14: no document is written down as verified unless the desk says it saw it'
);
select is(
  (select count(*)::int from public.admission_document_submission where application_id = (:'silent'::jsonb ->> 'application_id')::uuid and status = 'promised'
      and promised_deadline = current_date + 14),
  2, 'ACAD-14: the mandatory ones are owed within 14 days'
);

select * from finish();
rollback;
