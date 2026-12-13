-- pgTAP tests for audit step 1.16: family privacy (PORTAL-01, AUTH-01, PORTAL-02, HR-02).
--
--  PORTAL-01  a parent the office blocked from a child cannot link the child again himself
--  AUTH-01    the invite link gives away no phone number and cannot activate without the code
--  PORTAL-02  a parent reads his own guardian record only; the CNIC is for the roles that handle
--             identity papers
--  HR-02      the audit log's pay, bank and loan history is for the owner
begin;
select plan(85);

-- ── fixtures ─────────────────────────────────────────────────────────────────────────────
select public.provision_tenant('test-family-privacy', 'Family Privacy Co', 'owner@familyprivacy.test');
select id as tenant_id from public.tenant where slug = 'test-family-privacy' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as class1_id from public.class_level where tenant_id = :'tenant_id' and code = '1' \gset
select public.provision_tenant('test-family-privacy-b', 'Other School', 'owner@familyprivacyb.test');
select id as other_tenant_id from public.tenant where slug = 'test-family-privacy-b' \gset

select gen_random_uuid() as office_uid \gset
select gen_random_uuid() as father_uid \gset
insert into auth.users (id, phone, phone_confirmed_at, encrypted_password, aud, role)
values (:'father_uid', '923001110001', now(), 'x', 'authenticated', 'authenticated');
insert into auth.users (id, email, encrypted_password, aud, role)
values (:'office_uid', 'office@familyprivacy.test', 'x', 'authenticated', 'authenticated');

-- the claims each actor signs in with
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text as owner_claims \gset
select json_build_object('sub', :'office_uid', 'tenant_id', :'tenant_id', 'app_role', 'admissions_officer', 'campus_ids', json_build_array(:'campus_id'))::text as office_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'principal', 'campus_ids', json_build_array(:'campus_id'))::text as principal_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'principal', 'campus_ids', json_build_array(gen_random_uuid()))::text as far_principal_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'accountant', 'campus_ids', json_build_array(:'campus_id'))::text as accountant_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'receptionist', 'campus_ids', json_build_array(:'campus_id'))::text as reception_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'class_teacher', 'campus_ids', json_build_array(:'campus_id'))::text as teacher_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'nurse', 'campus_ids', json_build_array(:'campus_id'))::text as nurse_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'librarian', 'campus_ids', json_build_array(:'campus_id'))::text as librarian_claims \gset
select json_build_object('tenant_id', :'tenant_id', 'app_role', 'hr_manager', 'campus_ids', json_build_array(:'campus_id'))::text as hr_claims \gset
select json_build_object('tenant_id', :'other_tenant_id', 'app_role', 'owner')::text as other_owner_claims \gset
-- the father, once his account is active
select json_build_object('sub', :'father_uid', 'tenant_id', :'tenant_id', 'app_role', 'parent', 'campus_ids', json_build_array(:'campus_id'))::text as parent_claims \gset
-- the father's session before activation: by code, by password, and with no sign-in method at all
select json_build_object('sub', :'father_uid', 'amr', json_build_array(json_build_object('method', 'otp', 'timestamp', 1)))::text as code_session \gset
select json_build_object('sub', :'father_uid', 'amr', json_build_array(json_build_object('method', 'password', 'timestamp', 1)))::text as password_session \gset
select json_build_object('sub', :'father_uid')::text as bare_session \gset

set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.set_class_level_active(id, false) from public.class_level where tenant_id = :'tenant_id' and code <> '1';
select public.create_section(:'campus_id'::uuid, :'session_id'::uuid, :'class1_id'::uuid, 'A', 40) as section_id \gset

select public.create_student(:'campus_id'::uuid, 'Kid One', '2015-01-01'::date, 'male') as k1 \gset
select public.enrol_student(:'section_id'::uuid, :'k1'::uuid) as e1 \gset
select public.create_student(:'campus_id'::uuid, 'Kid Two', '2016-01-01'::date, 'female') as k2 \gset
select public.enrol_student(:'section_id'::uuid, :'k2'::uuid) as e2 \gset
select public.create_student(:'campus_id'::uuid, 'Kid Three', '2017-01-01'::date, 'male') as k3 \gset
select public.enrol_student(:'section_id'::uuid, :'k3'::uuid) as e3 \gset
select public.create_student(:'campus_id'::uuid, 'Kid Four', '2015-06-01'::date, 'female') as k4 \gset
select public.enrol_student(:'section_id'::uuid, :'k4'::uuid) as e4 \gset

select public.fn_find_or_create_guardian(p_name_en => 'Privacy Father', p_cnic => '35202-1111111-1', p_phone_e164 => '+923001110001') as father \gset
select public.link_guardian(:'k1'::uuid, :'father'::uuid, 'father'::public.guardian_relationship, true, true);
select public.link_guardian(:'k2'::uuid, :'father'::uuid, 'father'::public.guardian_relationship, true, true);
select public.link_guardian(:'k3'::uuid, :'father'::uuid, 'father'::public.guardian_relationship, true, true);
select public.fn_find_or_create_guardian(p_name_en => 'Privacy Mother', p_cnic => '35202-2222222-2', p_phone_e164 => '+923001110002') as mother \gset
select public.link_guardian(:'k4'::uuid, :'mother'::uuid, 'mother'::public.guardian_relationship, true, true);

reset role;
select gr_number as gr1 from public.student where id = :'k1' \gset
select gr_number as gr2 from public.student where id = :'k2' \gset
select gr_number as gr3 from public.student where id = :'k3' \gset
select gr_number as gr4 from public.student where id = :'k4' \gset

-- ══ PORTAL-01: "blocked by the office" is its own fact ═══════════════════════════════════

-- The office blocks the father from Kid Two before he has ever used the portal.
set local role authenticated;
select set_config('request.jwt.claims', :'office_claims', true);
select lives_ok(
  format('select public.set_guardian_portal_access(%L, %L, false)', :'k2', :'father'),
  'the office can block a parent from one child before the parent has a portal login'
);
reset role;
select is(
  (select portal_access from public.student_guardian where student_id = :'k2' and guardian_id = :'father'),
  false, 'a blocked link is off'
);
select isnt(
  (select portal_blocked_at from public.student_guardian where student_id = :'k2' and guardian_id = :'father'),
  null, 'the block is recorded with its time'
);
select is(
  (select portal_blocked_by from public.student_guardian where student_id = :'k2' and guardian_id = :'father'),
  :'office_uid'::uuid, 'the block is recorded with who did it'
);
select throws_ok(
  format('update public.student_guardian set portal_access = true where student_id = %L and guardian_id = %L', :'k2', :'father'),
  '23514', null,
  'a blocked link cannot be switched on while the block stands, whoever writes it'
);

-- ══ AUTH-01: what the invite link alone gives away, and what it can do ═══════════════════

-- The father claims Kid One at the signed-out front door. The server gets a token.
set local role service_role;
select public.start_guardian_claim('test-family-privacy', :'gr1', '111111', 'device-family-privacy-01') as claim \gset
reset role;
select is((:'claim'::jsonb ->> 'status'), 'otp', 'a parent not blocked from the child he names is sent a code');
select (:'claim'::jsonb ->> 'token') as claim_token \gset

-- The office also sends the mother an ordinary invite.
set local role authenticated;
select set_config('request.jwt.claims', :'office_claims', true);
select public.send_guardian_invite(:'mother'::uuid, 'sms') as mother_invite \gset
select (:'mother_invite'::jsonb ->> 'token') as mother_token \gset

-- Whoever holds a link, signed out, sees the phone with its middle hidden and nothing more.
set local role anon;
select set_config('request.jwt.claims', '{}', true);
select is(
  (select to_jsonb(p) ? 'phone_e164' from public.get_guardian_invite_preview(:'mother_token') p),
  false, 'the invite preview has no full phone number in it'
);
select is(
  (select p.phone_masked from public.get_guardian_invite_preview(:'mother_token') p),
  '+92********02', 'an ordinary invite shows the phone with its middle hidden'
);
select is(
  (select p.phone_masked from public.get_guardian_invite_preview(:'claim_token') p),
  '+92********01', 'a claim invite shows the phone with its middle hidden'
);
select ok(
  (select to_jsonb(p)::text !~ '3001110002' from public.get_guardian_invite_preview(:'mother_token') p),
  'the digits of the number appear nowhere in the preview'
);
select is(
  (select p.has_phone from public.get_guardian_invite_preview(:'mother_token') p),
  true, 'the preview says whether there is a phone to send a code to'
);
select is(
  (select p.valid from public.get_guardian_invite_preview(:'mother_token') p),
  true, 'the preview still says the invite is valid'
);
reset role;

select is(has_function_privilege('anon', 'public.guardian_invite_phone(text)', 'execute'), false, 'a signed-out caller cannot ask for the number behind an invite');
select is(has_function_privilege('authenticated', 'public.guardian_invite_phone(text)', 'execute'), false, 'a signed-in caller cannot ask for it either');
set local role service_role;
select is(public.guardian_invite_phone(:'mother_token'), '+923001110002', 'the server reads the full number to send the code');
select is(public.guardian_invite_phone('not-a-token'), null, 'an unknown link has no number behind it');
reset role;

select is(has_function_privilege('anon', 'public.register_guardian_otp_attempt(text,text)', 'execute'), false, 'a signed-out caller cannot record a right or wrong code');
select is(has_function_privilege('authenticated', 'public.register_guardian_otp_attempt(text,text)', 'execute'), false, 'a signed-in caller cannot record one either');
select is(has_function_privilege('service_role', 'public.register_guardian_otp_attempt(text,text)', 'execute'), true, 'the server records them');

-- Activation. The login carries the father's number in every attempt below.
set local role authenticated;
select set_config('request.jwt.claims', :'code_session', true);
select throws_ok(
  format('select public.activate_guardian_account(%L)', :'claim_token'),
  '42501', 'PHONE_NOT_VERIFIED',
  'the link does not activate while the server has recorded no right code'
);

reset role;
select public.register_guardian_otp_attempt(:'claim_token', 'verify_succeeded');
set local role authenticated;
select set_config('request.jwt.claims', :'password_session', true);
select throws_ok(
  format('select public.activate_guardian_account(%L)', :'claim_token'),
  '42501', 'PHONE_NOT_VERIFIED',
  'a session opened with a password does not activate, even with the right number on the login'
);
select set_config('request.jwt.claims', :'bare_session', true);
select throws_ok(
  format('select public.activate_guardian_account(%L)', :'claim_token'),
  '42501', 'PHONE_NOT_VERIFIED',
  'a session that does not say how it signed in does not activate'
);

reset role;
update public.guardian_otp_attempt set created_at = now() - interval '16 minutes' where guardian_id = :'father';
update public.guardian_invite set created_at = now() - interval '20 minutes' where guardian_id = :'father';
set local role authenticated;
select set_config('request.jwt.claims', :'code_session', true);
select throws_ok(
  format('select public.activate_guardian_account(%L)', :'claim_token'),
  '42501', 'PHONE_NOT_VERIFIED',
  'a right code entered more than 15 minutes ago does not activate'
);

reset role;
update public.guardian_invite set created_at = now() where guardian_id = :'father';
update public.guardian_otp_attempt set created_at = now() - interval '1 minute' where guardian_id = :'father';
set local role authenticated;
select set_config('request.jwt.claims', :'code_session', true);
select throws_ok(
  format('select public.activate_guardian_account(%L)', :'claim_token'),
  '42501', 'PHONE_NOT_VERIFIED',
  'a right code entered before this invite was made does not activate it'
);

reset role;
select is(
  (select auth_user_id from public.guardian where id = :'father'),
  null, 'none of the refused attempts linked a login to the parent'
);
update public.guardian_otp_attempt set created_at = now() where guardian_id = :'father';
set local role authenticated;
select set_config('request.jwt.claims', :'code_session', true);
select is(
  public.activate_guardian_account(:'claim_token'), :'father'::uuid,
  'a session opened by code, with a right code recorded for this invite, activates'
);
reset role;

-- ══ PORTAL-01 again: what activation and "link a child" do with a blocked child ══════════
select is(
  (select portal_access from public.student_guardian where student_id = :'k1' and guardian_id = :'father'),
  true, 'activation shows the parent the child he claimed'
);
select is(
  (select portal_access from public.student_guardian where student_id = :'k2' and guardian_id = :'father'),
  false, 'activation leaves the blocked child hidden'
);
select isnt(
  (select portal_blocked_at from public.student_guardian where student_id = :'k2' and guardian_id = :'father'),
  null, 'activation leaves the block in place'
);
select is(
  (select portal_access from public.student_guardian where student_id = :'k3' and guardian_id = :'father'),
  false, 'a brother not claimed yet is not shown'
);
select is(
  (select portal_blocked_at from public.student_guardian where student_id = :'k3' and guardian_id = :'father'),
  null, 'and that is "not linked yet", not a block'
);

set local role authenticated;
select set_config('request.jwt.claims', :'parent_claims', true);
select is(app.auth_guardian_student_ids(), array[:'k1'::uuid], 'the parent sees only the claimed child');
select is(
  (public.claim_additional_student(:'gr2', '111111') ->> 'status'), 'blocked',
  'the parent cannot link the blocked child again with its GR number and his CNIC digits'
);
select is(app.auth_guardian_student_ids(), array[:'k1'::uuid], 'the blocked child is still hidden after he tries');
select throws_ok(
  format('select public.fn_get_student_medical(%L)', :'k2'),
  '42501', 'FORBIDDEN',
  'the parent cannot read the medical record of the child he is blocked from'
);
-- For a child he sees, the same request passes the permission check. It then stops at the
-- health-record access log, which takes staff only (the portal has no medical page), so what
-- tells the two children apart here is which refusal comes back.
select throws_ok(
  format('select public.fn_get_student_medical(%L)', :'k1'),
  '23503', null,
  'for the child he sees, the request is not refused as forbidden'
);
select is(
  (public.claim_additional_student(:'gr3', '111111') ->> 'status'), 'linked',
  'a child that is only "not linked yet" is linked the usual way'
);
select throws_ok(
  format('select public.set_guardian_portal_access(%L, %L, true)', :'k2', :'father'),
  '42501', 'FORBIDDEN',
  'the parent cannot lift the block himself'
);

select set_config('request.jwt.claims', :'office_claims', true);
select lives_ok(
  format('select public.set_guardian_portal_access(%L, %L, true)', :'k2', :'father'),
  'the office lifts the block'
);
reset role;
select is(
  (select portal_blocked_at from public.student_guardian where student_id = :'k2' and guardian_id = :'father'),
  null, 'lifting the block clears it'
);
set local role authenticated;
select set_config('request.jwt.claims', :'parent_claims', true);
select is(
  (select array_agg(x order by x) from unnest(app.auth_guardian_student_ids()) x),
  (select array_agg(x order by x) from unnest(array[:'k1'::uuid, :'k2'::uuid, :'k3'::uuid]) x),
  'the parent sees the child again once the office allows it'
);
select throws_ok(
  format('select public.fn_get_student_medical(%L)', :'k2'),
  '23503', null,
  'and is no longer refused as forbidden on that child''s medical record'
);

-- A parent with no login yet, blocked from the only child he could name, is sent no code.
select set_config('request.jwt.claims', :'office_claims', true);
select public.set_guardian_portal_access(:'k4'::uuid, :'mother'::uuid, false);
set local role service_role;
select is(
  (public.start_guardian_claim('test-family-privacy', :'gr4', '222222', 'device-family-privacy-02') ->> 'status'), 'blocked',
  'the signed-out front door answers "blocked" and sends no code'
);
reset role;
select is(
  (select count(*)::int from public.guardian_claim where guardian_id = :'mother'),
  0, 'no claim is opened for a blocked parent'
);

-- ══ PORTAL-02: who reads a guardian's record, and the CNIC on it ═════════════════════════
set local role authenticated;
select set_config('request.jwt.claims', :'parent_claims', true);
select is(
  (select array_agg(id) from public.guardian),
  array[:'father'::uuid],
  'a parent reads his own guardian record and no other family''s'
);

select set_config('request.jwt.claims', :'teacher_claims', true);
select is((select count(*)::int from public.guardian), 2, 'a class teacher still reads the guardians of the campus (name and phone)');
select set_config('request.jwt.claims', :'librarian_claims', true);
select is((select count(*)::int from public.guardian), 0, 'a librarian reads no guardian records');
select set_config('request.jwt.claims', :'hr_claims', true);
select is((select count(*)::int from public.guardian), 0, 'an HR manager reads no guardian records');

select set_config('request.jwt.claims', :'owner_claims', true);
select throws_ok(
  'select cnic from public.guardian',
  '42501', null,
  'the CNIC column is not readable straight from the table, even by the owner'
);
select throws_ok(
  'select cnic_digits from public.guardian',
  '42501', null,
  'nor is its digits-only copy'
);
select throws_ok(
  'select father_cnic from public.family_group',
  '42501', null,
  'nor the father''s CNIC on a family'
);
select lives_ok('select id, name_en, phone_e164, auth_user_id, profession_id from public.guardian', 'the rest of a guardian record reads as before');
select lives_ok('select id, family_no, primary_guardian_id from public.family_group', 'the rest of a family record reads as before');
reset role;

-- A column added to either table later must be granted, or every screen that reads it breaks.
select is(
  (select array_agg(a.attname::text order by a.attname)
     from pg_attribute a
    where a.attrelid = 'public.guardian'::regclass and a.attnum > 0 and not a.attisdropped
      and not has_column_privilege('authenticated', 'public.guardian', a.attname, 'select')),
  array['cnic', 'cnic_digits'],
  'every guardian column except the CNIC ones is readable by signed-in users'
);
select is(
  (select array_agg(a.attname::text order by a.attname)
     from pg_attribute a
    where a.attrelid = 'public.family_group'::regclass and a.attnum > 0 and not a.attisdropped
      and not has_column_privilege('authenticated', 'public.family_group', a.attname, 'select')),
  array['father_cnic'],
  'every family column except the father''s CNIC is readable by signed-in users'
);
select is(has_table_privilege('anon', 'public.guardian', 'select'), false, 'a signed-out caller has no read on guardian at all');
select is(has_table_privilege('anon', 'public.family_group', 'select'), false, 'nor on family_group');

-- One guardian's CNIC, through its own function.
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select is(app.fn_guardian_cnic(:'father'::uuid), '35202-1111111-1', 'the owner reads a parent''s CNIC');
select set_config('request.jwt.claims', :'office_claims', true);
select is(app.fn_guardian_cnic(:'father'::uuid), '35202-1111111-1', 'the admissions officer of the campus reads it');
select set_config('request.jwt.claims', :'accountant_claims', true);
select is(app.fn_guardian_cnic(:'father'::uuid), null, 'the accountant does not');
select set_config('request.jwt.claims', :'reception_claims', true);
select is(app.fn_guardian_cnic(:'father'::uuid), '35202-1111111-1', 'the receptionist of the campus reads it');
select set_config('request.jwt.claims', :'far_principal_claims', true);
select is(app.fn_guardian_cnic(:'father'::uuid), null, 'a principal of another campus does not');
select set_config('request.jwt.claims', :'teacher_claims', true);
select is(app.fn_guardian_cnic(:'father'::uuid), null, 'a class teacher does not');
select set_config('request.jwt.claims', :'nurse_claims', true);
select is(app.fn_guardian_cnic(:'father'::uuid), null, 'a nurse does not');
select set_config('request.jwt.claims', :'parent_claims', true);
select is(app.fn_guardian_cnic(:'mother'::uuid), null, 'a parent does not read another parent''s CNIC');
select set_config('request.jwt.claims', :'other_owner_claims', true);
select is(app.fn_guardian_cnic(:'father'::uuid), null, 'the owner of another school does not');

-- The family list.
select set_config('request.jwt.claims', :'owner_claims', true);
select is(
  (select array_agg(i.father_cnic order by i.father_cnic) from public.family_group_identity() i),
  array['35202-1111111-1'],
  'the owner gets the father''s CNIC of each family'
);
select set_config('request.jwt.claims', :'teacher_claims', true);
select is((select count(*)::int from public.family_group_identity()), 0, 'a class teacher gets none');
select set_config('request.jwt.claims', :'other_owner_claims', true);
select is((select count(*)::int from public.family_group_identity()), 0, 'the owner of another school gets none of this school''s');

-- Search by CNIC: the student list, the search box and the report builder.
select set_config('request.jwt.claims', :'owner_claims', true);
select is(public.guardian_ids_by_cnic('35202-1111111-1'), array[:'father'::uuid], 'the owner finds a parent by CNIC, typed with dashes');
select is(public.guardian_ids_by_cnic('3520211111111'), array[:'father'::uuid], 'or without');
select is(public.guardian_ids_by_cnic('1111111'), '{}'::uuid[], 'part of a CNIC finds nobody');
select is(
  (select count(*)::int from public.global_search('3520211111111', 10) where entity_type = 'guardian' and match_field = 'cnic'),
  1, 'the search box finds the parent by CNIC for the owner'
);
select is(
  (select count(*)::int from public.global_search('3520211111111', 10) where display_label ~ '35202' or subtitle ~ '35202'),
  0, 'and does not print the CNIC in the result'
);
select is(
  (select guardian_cnic from public.v_ds_student_enrolment where gr_number = :'gr1'),
  '35202-1111111-1', 'the report builder shows the owner a parent''s CNIC'
);

select set_config('request.jwt.claims', :'teacher_claims', true);
select is(public.guardian_ids_by_cnic('3520211111111'), '{}'::uuid[], 'a class teacher finds nobody by CNIC');
select is(
  (select count(*)::int from public.global_search('3520211111111', 10) where entity_type = 'guardian'),
  0, 'the search box does not confirm a CNIC to a class teacher'
);
select is(
  (select count(*)::int from public.v_ds_student_enrolment where gr_number = :'gr1'),
  1, 'the report builder still lists the student for a class teacher'
);
select is(
  (select guardian_cnic from public.v_ds_student_enrolment where gr_number = :'gr1'),
  null, 'with the CNIC column empty'
);

-- ══ HR-02: pay, bank and loan history in the audit log is for the owner ══════════════════
select set_config('request.jwt.claims', :'owner_claims', true);
insert into public.payroll_config (campus_id, tenant_id, late_marks_per_absence) values (:'campus_id', :'tenant_id', 4)
on conflict (campus_id) do update set late_marks_per_absence = public.payroll_config.late_marks_per_absence + 1;
select cmp_ok(
  (select count(*)::int from public.audit_log where tenant_id = :'tenant_id' and table_name = 'payroll_config'),
  '>=', 1, 'the owner reads the history of a payroll table'
);

select set_config('request.jwt.claims', :'principal_claims', true);
select is(
  (select count(*)::int from public.audit_log where tenant_id = :'tenant_id' and table_name = 'payroll_config'),
  0, 'a principal does not'
);
select cmp_ok(
  (select count(*)::int from public.audit_log where tenant_id = :'tenant_id' and table_name = 'student'),
  '>=', 4, 'a principal still reads the rest of the audit log'
);
select is(
  (select count(*)::int from public.audit_log
    where tenant_id = :'tenant_id' and table_name = any (array(select table_name from public.audit_owner_only_table))),
  0, 'a principal reads no history of any pay, bank, loan, payroll or settlement table'
);
reset role;

select is(
  (select array_agg(t.table_name order by t.table_name) from public.audit_owner_only_table t where to_regclass('public.' || t.table_name) is null),
  null, 'every name on the owner-only list is a real table'
);
select ok(
  (select array_agg(t.table_name::text) from public.audit_owner_only_table t)
    @> array['employee_salary_structure', 'employee_bank_detail', 'staff_bank_account', 'staff_loan', 'payroll_run', 'payroll_run_line', 'payslip', 'staff_settlement'],
  'salary, bank, loan, payroll and settlement tables are on the list'
);

select * from finish();
rollback;
