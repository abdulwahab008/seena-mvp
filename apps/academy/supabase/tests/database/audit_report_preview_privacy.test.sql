-- pgTAP tests for audit step 3.33b (ACADEMY_AUDIT.md: HR-08).
--
-- On screen the report builder hides the values of personal-data columns; they leave the
-- system only through the export, which asks for a reason and writes the report audit.
begin;
select plan(24);

-- ── fixtures ─────────────────────────────────────────────────────────────────
select public.provision_tenant('test-audit333b-r', 'Audit 333b R', 'owner@audit333b-r.test');
select id as tenant_id from public.tenant where slug = 'test-audit333b-r' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select id as session_id from public.academic_session where tenant_id = :'tenant_id' \gset
select id as class9 from public.class_level where tenant_id = :'tenant_id' and code = '9' \gset
insert into public.class_section (tenant_id, campus_id, session_id, class_level_id, name, capacity)
values (:'tenant_id', :'campus_id', :'session_id', :'class9', '9-A', 40) returning id as sec_a \gset

select gen_random_uuid() as owner_uid \gset
insert into auth.users (id, email, aud, role, encrypted_password) values (:'owner_uid', 'o@audit333b-r.test', 'authenticated', 'authenticated', 'x');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values (:'owner_uid', :'tenant_id', 'owner', 'Olivia Owner');
select json_build_object('sub', :'owner_uid', 'tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text as owner_claims \gset

select set_config('request.jwt.claims', :'owner_claims', true);
insert into public.student (tenant_id, campus_id, gr_number, name_en, dob, gender) values
  (:'tenant_id', :'campus_id', 'RP001', 'Ahmed Raza', '2011-03-04', 'male'),
  (:'tenant_id', :'campus_id', 'RP002', 'Bilal Khan', '2011-03-04', 'male'),
  (:'tenant_id', :'campus_id', 'RP003', 'Sana Tariq', '2012-07-08', 'female');
insert into public.enrolment (tenant_id, campus_id, session_id, student_id, class_level_id, section_id)
select tenant_id, campus_id, :'session_id', id, :'class9', :'sec_a' from public.student where tenant_id = :'tenant_id';
insert into public.guardian (tenant_id, name_en, cnic, phone_e164, email)
values (:'tenant_id', 'Raza Ahmed', '35202-7654321-1', '+923007654321', 'raza@example.test') returning id as g1 \gset
insert into public.student_guardian (tenant_id, student_id, guardian_id, relationship, is_primary, receives_billing)
select tenant_id, id, :'g1', 'father', true, true from public.student where tenant_id = :'tenant_id' and gr_number = 'RP001';

select '{"columns":["gr_number","student_name","dob","guardian_cnic","guardian_phone","guardian_email"],"order_by":[{"column":"gr_number"}]}' as def_list \gset

-- ── 1. a list on screen ──────────────────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', :'owner_claims', true);
select public.fn_preview_report('ds_student_enrolment', :'def_list'::jsonb) as p1 \gset
select is(:'p1'::jsonb -> 'rows' -> 0 ->> 'gr_number', 'RP001', 'the GR number is shown');
select is(:'p1'::jsonb -> 'rows' -> 0 ->> 'student_name', 'Ahmed Raza', 'the name is shown');
select is(:'p1'::jsonb -> 'rows' -> 0 ->> 'guardian_cnic', '••••', 'the guardian CNIC is hidden');
select is(:'p1'::jsonb -> 'rows' -> 0 ->> 'guardian_phone', '••••', 'the guardian phone is hidden');
select is(:'p1'::jsonb -> 'rows' -> 0 ->> 'guardian_email', '••••', 'the guardian email is hidden');
select is(:'p1'::jsonb -> 'rows' -> 0 ->> 'dob', '••••', 'the date of birth is hidden');
select is(jsonb_typeof(:'p1'::jsonb -> 'rows' -> 1 -> 'guardian_phone'), 'null', 'a missing phone number still shows as missing');
select is(:'p1'::jsonb -> 'masked_columns', '["dob", "guardian_cnic", "guardian_email", "guardian_phone"]'::jsonb, 'the answer says which columns were hidden');
select ok((:'p1'::jsonb ->> 'notice') like 'Personal data is hidden on screen (Date of birth, Guardian CNIC, Guardian email, Guardian phone).%export it with a reason%',
          'and tells the reader how to get the values');
select ok(:'p1'::text not like '%35202-7654321-1%' and :'p1'::text not like '%923007654321%' and :'p1'::text not like '%2011-03-04%',
          'none of the values are anywhere in the answer');
select is((:'p1'::jsonb ->> 'total_rows')::int, 3, 'the row count is unchanged');

-- ── 2. filters still work on a hidden column; a report without personal data is untouched ──
select is(jsonb_array_length(public.fn_preview_report('ds_student_enrolment',
            '{"columns":["gr_number","guardian_cnic"],"filters":[{"column":"guardian_cnic","op":"eq","value":"35202-7654321-1"}]}'::jsonb) -> 'rows'), 1,
          'a filter on a hidden column still finds the row');
select public.fn_preview_report('ds_student_enrolment', '{"columns":["gr_number","student_name","class_name"]}'::jsonb) as p2 \gset
select is(:'p2'::jsonb -> 'masked_columns', '[]'::jsonb, 'a report with no personal data hides nothing');
select is(:'p2'::jsonb ->> 'notice', null, 'and carries no notice');

-- ── 3. grouped reports ───────────────────────────────────────────────────────
select public.fn_preview_report('ds_student_enrolment',
  '{"group_by":["dob"],"measures":[{"fn":"count","column":"guardian_phone"},{"fn":"max","column":"guardian_phone"}],"order_by":[{"column":"dob"}]}'::jsonb) as p3 \gset
select is(:'p3'::jsonb -> 'rows' -> 0 ->> 'dob', '••••', 'grouping by date of birth does not reveal the dates');
select is((:'p3'::jsonb -> 'rows' -> 0 ->> 'row_count')::int, 2, 'the number of rows in each group is shown');
select is((:'p3'::jsonb -> 'rows' -> 0 ->> 'count_guardian_phone')::int, 1, 'a count of a personal-data column is a number and is shown');
select is(:'p3'::jsonb -> 'rows' -> 0 ->> 'max_guardian_phone', '••••', 'a maximum of a personal-data column is a value and is hidden');

-- ── 4. a saved report run on screen, and its export ──────────────────────────
select public.save_report('Contacts', 'ds_student_enrolment', :'def_list'::jsonb, false) as r_saved \gset
select is(public.fn_run_saved_report(:'r_saved'::uuid) -> 'rows' -> 0 ->> 'guardian_cnic', '••••', 'a saved report run on screen hides the values too');
select throws_ok(format($$ select public.request_saved_report_export(%L, 'xlsx', null) $$, :'r_saved'), '22023', 'REASON_REQUIRED_FOR_PII_EXPORT',
                 'the export of the same report is refused without a reason');
select lives_ok(format($$ select public.request_saved_report_export(%L, 'xlsx', 'Annual return to the education board') $$, :'r_saved'),
                'with a reason the export is accepted');
select is((select contains_pii::text || ' | ' || reason || ' | ' || destination from public.report_audit where tenant_id = :'tenant_id' and user_id = :'owner_uid'),
          'true | Annual return to the education board | xlsx', 'and is written to the report audit as an export of personal data');
reset role;
select is(app.fn_report_execute(app.fn_report_plan('ds_student_enrolment', :'def_list'::jsonb), 0, 10, jsonb_build_object('tenant_id', :'tenant_id'))
            -> 'rows' -> 0 ->> 'guardian_cnic', '35202-7654321-1', 'the exported file still carries the real values');

-- ── 5. the helper ────────────────────────────────────────────────────────────
select ok(not has_function_privilege('anon', 'app.fn_report_mask_preview(jsonb)', 'execute')
          and not (select prosecdef from pg_proc where oid = 'app.fn_report_mask_preview(jsonb)'::regprocedure),
          'the masking helper is closed to visitors and runs with the caller''s own rights');

select * from finish();
rollback;
