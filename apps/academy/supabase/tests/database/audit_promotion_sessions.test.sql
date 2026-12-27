-- pgTAP tests for 20270115020000_audit_promotion_and_sessions.sql
-- (audit findings ACAD-11, ACAD-15 and the roll-number and offer parts of ACAD-16).
begin;
select plan(47);

select public.provision_tenant('test-audit-promo-co', 'Audit Promo Co', 'owner@auditpromo.test');
select id as tenant_id from public.tenant where slug = 'test-audit-promo-co' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session0 from public.academic_session where tenant_id = :'tenant_id' \gset
select id as class6 from public.class_level where tenant_id = :'tenant_id' and code = '6' \gset
select id as class7 from public.class_level where tenant_id = :'tenant_id' and code = '7' \gset
insert into public.campus (tenant_id, name, code) values (:'tenant_id', 'Second Campus', 'C2') returning id as campus2_id \gset

-- A second school with nothing in it yet.
select public.provision_tenant('test-audit-promo-new', 'Audit Promo New', 'owner@auditpromonew.test');
select id as new_tenant_id from public.tenant where slug = 'test-audit-promo-new' \gset
select id as new_campus_id from public.campus where tenant_id = :'new_tenant_id' \gset

select gen_random_uuid() as owner_id \gset
select gen_random_uuid() as teacher_id \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role) values
  (:'owner_id', 'o@auditpromo.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'teacher_id', 't@auditpromo.test', 'x', now(), 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_id', :'tenant_id', 'owner', 'Owner'),
  (:'teacher_id', :'tenant_id', 'class_teacher', 'Class Teacher');

select json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_id')::text as owner_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'principal', 'campus_ids', json_build_array(:'campus_id'))::text as principal_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'principal', 'campus_ids', json_build_array(:'campus2_id'))::text as other_principal_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'class_teacher', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'teacher_id')::text as teacher_claims \gset
select json_build_object('tenant_id', :'new_tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'new_campus_id'))::text as new_owner_claims \gset

set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);

select public.create_academic_session(:'campus_id'::uuid, 'next year', (current_date + interval '1 year')::date, (current_date + interval '2 years' - interval '1 day')::date) as next_id \gset
select public.create_section(:'campus_id'::uuid, :'session0'::uuid, :'class6'::uuid, 'A', 50) as sec6 \gset
select public.create_section(:'campus_id'::uuid, :'session0'::uuid, :'class6'::uuid, 'B', 50) as sec6b \gset
select public.create_section(:'campus_id'::uuid, :'session0'::uuid, :'class7'::uuid, 'A', 50) as sec7 \gset
select public.create_section(:'campus_id'::uuid, :'next_id'::uuid, :'class6'::uuid, 'A', 50) as sec6_next \gset
select public.create_section(:'campus_id'::uuid, :'next_id'::uuid, :'class7'::uuid, 'A', 50) as sec7_next \gset
select public.assign_class_teacher(:'sec6'::uuid, :'teacher_id'::uuid, current_date - 30);

select public.create_student(:'campus_id'::uuid, 'Plain One', '2014-01-01'::date, 'male') as s_plain \gset
select public.enrol_student(:'sec6'::uuid, :'s_plain'::uuid) as e_plain \gset
select public.create_student(:'campus_id'::uuid, 'Plain Two', '2014-01-01'::date, 'female') as s_plain2 \gset
select public.enrol_student(:'sec6'::uuid, :'s_plain2'::uuid) as e_plain2 \gset
select public.create_student(:'campus_id'::uuid, 'Detained Child', '2014-01-01'::date, 'male') as s_det \gset
select public.enrol_student(:'sec6'::uuid, :'s_det'::uuid) as e_det \gset
select public.create_student(:'campus_id'::uuid, 'Undecided Child', '2014-01-01'::date, 'female') as s_pend \gset
select public.enrol_student(:'sec6'::uuid, :'s_pend'::uuid) as e_pend \gset
select public.create_student(:'campus_id'::uuid, 'Other Section', '2014-01-01'::date, 'male') as s_b \gset
select public.enrol_student(:'sec6b'::uuid, :'s_b'::uuid) as e_b \gset
-- Class 7 has no class 8 section in the new year, so this one cannot be placed.
select public.create_student(:'campus_id'::uuid, 'No Section Ahead', '2013-01-01'::date, 'male') as s_seven \gset
select public.enrol_student(:'sec7'::uuid, :'s_seven'::uuid) as e_seven \gset

reset role;
insert into public.promotion_decision (tenant_id, campus_id, session_id, class_level_id, enrolment_id, student_id, decision, system_decision) values
  (:'tenant_id', :'campus_id', :'session0', :'class6', :'e_det', :'s_det', 'detained', 'detained'),
  (:'tenant_id', :'campus_id', :'session0', :'class6', :'e_pend', :'s_pend', 'pending', 'pending'),
  (:'tenant_id', :'campus_id', :'session0', :'class6', :'e_plain2', :'s_plain2', 'promoted', 'promoted');
set local role authenticated;

-- ══ ACAD-16: roll numbers ════════════════════════════════════════════════════════════════════
select set_config('request.jwt.claims', :'teacher_claims', true);
select lives_ok(format($$ select public.fn_set_roll_no(%L, 5) $$, :'e_plain'), 'ACAD-16: a class teacher sets a roll number in their own section');
select throws_ok(format($$ select public.fn_set_roll_no(%L, 5) $$, :'e_b'), '42501', 'FORBIDDEN', 'ACAD-16: but not in a section that is not theirs');
select throws_ok(format($$ select public.fn_set_roll_no(%L, 0) $$, :'e_plain'), '23514', 'ROLL_NO_INVALID', 'ACAD-16: roll number 0 is refused');
select throws_ok(format($$ select public.fn_set_roll_no(%L, 10000) $$, :'e_plain'), '23514', 'ROLL_NO_INVALID', 'ACAD-16: and so is 10000');
select throws_ok(format($$ select public.fn_resequence_roll_numbers(%L, %L) $$, :'sec6b', :'session0'), '42501', 'FORBIDDEN', 'ACAD-16: a class teacher cannot renumber another section');
select lives_ok(format($$ select public.fn_resequence_roll_numbers(%L, %L) $$, :'sec6', :'session0'), 'ACAD-16: and can renumber their own');
select set_config('request.jwt.claims', :'other_principal_claims', true);
select throws_ok(format($$ select public.fn_set_roll_no(%L, 9) $$, :'e_plain'), '42501', 'FORBIDDEN', 'ACAD-16: a principal of another campus cannot set a roll number here');
select set_config('request.jwt.claims', :'principal_claims', true);
select lives_ok(format($$ select public.fn_set_roll_no(%L, 9) $$, :'e_b'), 'ACAD-16: the campus''s own principal can');

-- ══ ACAD-11: a run starts from the recorded decisions ════════════════════════════════════════
select (public.start_session_rollover(:'campus_id'::uuid, :'session0'::uuid, :'next_id'::uuid) ->> 'run_id') as run_id \gset
select is((select decision::text from public.session_rollover_decision where run_id = :'run_id' and student_id = :'s_det'), 'retain', 'ACAD-11: a detained pupil is set to repeat the class');
select is((select target_class_id from public.session_rollover_decision where run_id = :'run_id' and student_id = :'s_det'), :'class6'::uuid, 'ACAD-11: in the same class');
select is((select decision::text || '|' || error_code from public.session_rollover_decision where run_id = :'run_id' and student_id = :'s_pend'), 'hold|PROMOTION_PENDING', 'ACAD-11: a pupil whose decision is pending is held, and the reason is kept');
select is((select decision::text from public.session_rollover_decision where run_id = :'run_id' and student_id = :'s_plain'), 'promote', 'a pupil with no recorded decision is promoted, as before');
select is((select decision::text from public.session_rollover_decision where run_id = :'run_id' and student_id = :'s_plain2'), 'promote', 'and so is a pupil recorded as promoted');

select throws_ok(format($$ select public.set_rollover_decision(%L, %L, 'promote') $$, :'run_id', :'s_det'), '23514', 'PROMOTION_BLOCKED', 'ACAD-11: a detained pupil cannot be set to promote by hand');
select throws_ok(format($$ select public.set_rollover_decision(%L, %L, 'pass_out') $$, :'run_id', :'s_det'), '23514', 'PROMOTION_BLOCKED', 'ACAD-11: nor to pass out');
select throws_ok(format($$ select public.set_rollover_decisions_bulk(%L, array[%L]::uuid[], 'promote') $$, :'run_id', :'s_pend'), '23514', 'PROMOTION_BLOCKED', 'ACAD-11: the bulk change refuses an undecided pupil too');
select lives_ok(format($$ select public.set_rollover_decision(%L, %L, 'hold') $$, :'run_id', :'s_det'), 'ACAD-11: holding a detained pupil is allowed');
select lives_ok(format($$ select public.set_rollover_decision(%L, %L, 'retain') $$, :'run_id', :'s_det'), 'ACAD-11: and so is retaining them');

-- ══ ACAD-11: failures are counted apart from holds ═══════════════════════════════════════════
select public.execute_rollover_batch(:'run_id'::uuid) as batch \gset
select is((:'batch'::jsonb ->> 'status'), 'completed', 'the run completes');
select is((:'batch'::jsonb ->> 'promoted_count')::int, 3, 'three pupils are promoted (two in section A, one in section B)');
select is((:'batch'::jsonb ->> 'retained_count')::int, 1, 'ACAD-11: the detained pupil is retained, not an error');
select is((:'batch'::jsonb ->> 'held_count')::int, 1, 'ACAD-11: one pupil is held on purpose');
select is((:'batch'::jsonb ->> 'failed_count')::int, 1, 'ACAD-11: the pupil with no section ahead is counted as a failure, not as held');
select is((select error_code from public.session_rollover_decision where run_id = :'run_id' and student_id = :'s_seven'), 'NO_TARGET_SECTION', 'ACAD-11: and the cause is kept on the row');
select is(
  (select class_level_id from public.enrolment where student_id = :'s_det' and session_id = :'next_id' and deleted_at is null),
  :'class6'::uuid,
  'ACAD-11: the detained pupil is enrolled in the same class of the new year'
);
select is((select count(*)::int from public.enrolment where student_id = :'s_pend' and session_id = :'next_id'), 0, 'ACAD-11: the undecided pupil is not moved');
select ok((public.rollover_run_summary(:'run_id'::uuid) ? 'failed_count'), 'the run summary carries the failure count');

-- ══ ACAD-15: switching the current session is checked first ══════════════════════════════════
select public.session_switch_check(:'next_id'::uuid) as chk \gset
select is((:'chk'::jsonb ->> 'students_not_moved')::int, 2, 'ACAD-15: the check counts the pupils still only in the old year');
select is((:'chk'::jsonb ->> 'needs_confirm')::boolean, true, 'ACAD-15: so the switch needs a confirmation');
select throws_ok(format($$ select public.set_current_session(%L) $$, :'next_id'), '55000', 'SESSION_SWITCH_NEEDS_CONFIRM', 'ACAD-15: without it the switch is refused');
select is((select is_current from public.academic_session where id = :'session0'), true, 'ACAD-15: and nothing has changed');

select set_config('request.jwt.claims', :'other_principal_claims', true);
select throws_ok(format($$ select public.session_switch_check(%L) $$, :'next_id'), '42501', 'FORBIDDEN', 'ACAD-15: a principal of another campus cannot look at this campus''s switch');
select throws_ok(format($$ select public.set_current_session(%L, true) $$, :'next_id'), '42501', 'FORBIDDEN', 'ACAD-15: or make it');

select set_config('request.jwt.claims', :'principal_claims', true);
select lives_ok(format($$ select public.set_current_session(%L, true) $$, :'next_id'), 'ACAD-15: the campus''s own principal confirms and switches');
select is((select is_current::text || '|' || status::text from public.academic_session where id = :'next_id'), 'true|active', 'the new year is current');
select is((select is_current::text || '|' || status::text from public.academic_session where id = :'session0'), 'false|closed', 'the old year is closed');

-- A session for the whole school.
select throws_ok(
  format($$ select public.create_academic_session(null, 'whole school', %L, %L) $$, (current_date + interval '1 year')::date, (current_date + interval '2 years' - interval '1 day')::date),
  '42501', 'FORBIDDEN', 'a principal cannot create a session for the whole school'
);
select set_config('request.jwt.claims', :'owner_claims', true);
select public.create_academic_session(null, 'whole school later', (current_date + interval '10 years')::date, (current_date + interval '11 years' - interval '1 day')::date) as whole_id \gset
select set_config('request.jwt.claims', :'principal_claims', true);
select throws_ok(format($$ select public.set_current_session(%L) $$, :'whole_id'), '42501', 'FORBIDDEN', 'ACAD-15: a whole-school session is the owner''s to switch');
select set_config('request.jwt.claims', :'owner_claims', true);
select lives_ok(format($$ select public.set_current_session(%L) $$, :'whole_id'), 'ACAD-15: the owner can make a whole-school session current (it used to answer "not found")');

-- A new school with no pupils and no sections is not asked to confirm anything.
select set_config('request.jwt.claims', :'new_owner_claims', true);
select public.create_academic_session(:'new_campus_id'::uuid, 'second year', (current_date + interval '1 year')::date, (current_date + interval '2 years' - interval '1 day')::date) as new_next \gset
select lives_ok(format($$ select public.set_current_session(%L) $$, :'new_next'), 'ACAD-15: an empty school switches without a confirmation');

-- ══ ACAD-16: admission offers ════════════════════════════════════════════════════════════════
select set_config('request.jwt.claims', :'owner_claims', true);
select public.create_enquiry(p_campus_id => :'campus_id'::uuid, p_session_id => :'next_id'::uuid, p_child_name => 'Offer Child', p_dob => '2014-05-05'::date,
  p_class_applied_id => :'class6'::uuid, p_parent_name => 'Offer Parent', p_phone => '03005557001', p_whatsapp_opt_in => false, p_source => 'walk_in'::public.enquiry_source) as enquiry_id \gset
select public.fn_submit_application(:'enquiry_id'::uuid) as app_id \gset

select set_config('request.jwt.claims', :'other_principal_claims', true);
select throws_ok(format($$ select public.fn_issue_offer(%L, 2000) $$, :'app_id'), '42501', 'FORBIDDEN', 'ACAD-16: a principal of another campus cannot issue an offer here');
select set_config('request.jwt.claims', :'principal_claims', true);
select throws_ok(format($$ select public.fn_issue_offer(%L, 2000, 0) $$, :'app_id'), '22023', 'OFFER_VALID_DAYS_INVALID', 'ACAD-16: an offer valid for 0 days is refused');
select throws_ok(format($$ select public.fn_issue_offer(%L, 2000, 400) $$, :'app_id'), '22023', 'OFFER_VALID_DAYS_INVALID', 'ACAD-16: and one valid for 400 days');
select public.fn_issue_offer(:'app_id'::uuid, 2000, 7) as offer_id \gset

select throws_ok(format($$ select public.fn_extend_offer(%L, now() - interval '1 day', 'late') $$, :'offer_id'), '22008', 'OFFER_EXPIRY_INVALID', 'ACAD-16: an offer cannot be "extended" into the past');
select throws_ok(format($$ select public.fn_extend_offer(%L, now() + interval '400 days', 'late') $$, :'offer_id'), '22008', 'OFFER_EXPIRY_INVALID', 'ACAD-16: or by more than 180 days');
select set_config('request.jwt.claims', :'other_principal_claims', true);
select throws_ok(format($$ select public.fn_extend_offer(%L, now() + interval '10 days', 'late') $$, :'offer_id'), '42501', 'FORBIDDEN', 'ACAD-16: a principal of another campus cannot extend it');
select set_config('request.jwt.claims', :'principal_claims', true);
select lives_ok(format($$ select public.fn_extend_offer(%L, now() + interval '10 days', 'parent asked for time') $$, :'offer_id'), 'ACAD-16: the campus''s own principal extends it by ten days');

select * from finish();
rollback;
