-- Audit step 3.35 (ARCH-07, PERF-05): saves that succeed or fail as a whole, and pages that ask once.
begin;
select plan(46);

select public.provision_tenant('test-onecall-a', 'One Call A', 'owner@onecalla.test');
select public.provision_tenant('test-onecall-b', 'One Call B', 'owner@onecallb.test');
select id as ta from public.tenant where slug = 'test-onecall-a' \gset
select id as tb from public.tenant where slug = 'test-onecall-b' \gset
select id as ca from public.campus where tenant_id = :'ta' \gset
select id as cb from public.campus where tenant_id = :'tb' \gset
select id as session_a from public.academic_session where tenant_id = :'ta' order by is_current desc limit 1 \gset
select id as session_b from public.academic_session where tenant_id = :'tb' order by is_current desc limit 1 \gset
select id as class1_a from public.class_level where tenant_id = :'ta' and code = '1' \gset
select id as class1_b from public.class_level where tenant_id = :'tb' and code = '1' \gset
select public.seed_default_segments(:'ta'::uuid);
select public.seed_default_segments(:'tb'::uuid);
select id as segment_a from public.message_segment where tenant_id = :'ta' limit 1 \gset
select id as segment_b from public.message_segment where tenant_id = :'tb' limit 1 \gset

select gen_random_uuid() as owner_a \gset
select gen_random_uuid() as principal_a \gset
select gen_random_uuid() as teacher_a \gset
select gen_random_uuid() as parent_a \gset
select gen_random_uuid() as owner_b \gset
select gen_random_uuid() as teacher_b \gset
select gen_random_uuid() as guardian_a \gset
insert into auth.users (id, email, aud, role, encrypted_password) values
  (:'owner_a', 'o@onecalla.test', 'authenticated', 'authenticated', 'x'),
  (:'principal_a', 'p@onecalla.test', 'authenticated', 'authenticated', 'x'),
  (:'teacher_a', 't@onecalla.test', 'authenticated', 'authenticated', 'x'),
  (:'parent_a', 'parent@onecalla.test', 'authenticated', 'authenticated', 'x'),
  (:'owner_b', 'o@onecallb.test', 'authenticated', 'authenticated', 'x'),
  (:'teacher_b', 't@onecallb.test', 'authenticated', 'authenticated', 'x');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_a', :'ta', 'owner', 'Owner A'), (:'principal_a', :'ta', 'principal', 'Principal A'),
  (:'teacher_a', :'ta', 'subject_teacher', 'Teacher A'), (:'parent_a', :'ta', 'parent', 'Parent A'),
  (:'owner_b', :'tb', 'owner', 'Owner B'), (:'teacher_b', :'tb', 'subject_teacher', 'Teacher B');
insert into public.user_campus (user_id, campus_id, tenant_id) values
  (:'principal_a', :'ca', :'ta'), (:'teacher_a', :'ca', :'ta'), (:'teacher_b', :'cb', :'tb')
on conflict do nothing;

select gen_random_uuid() as stu1 \gset
select gen_random_uuid() as stu2 \gset
select gen_random_uuid() as stu3 \gset
select gen_random_uuid() as stu_b \gset
insert into public.student (id, tenant_id, campus_id, gr_number, name_en, father_name_en, dob, gender, status) values
  (:'stu1', :'ta', :'ca', 'GR-10', 'Ali Khan', 'Khan Senior', '2014-01-01', 'male', 'active'),
  (:'stu2', :'ta', :'ca', 'GR-11', ' ali khan', 'khan senior ', '2014-01-01', 'male', 'active'),
  (:'stu3', :'ta', :'ca', 'GR-12', 'Sara Malik', 'Malik Senior', '2014-02-02', 'female', 'active'),
  (:'stu_b', :'tb', :'cb', 'GR-10', 'Ali Khan', 'Khan Senior', '2014-01-01', 'male', 'active');
insert into public.class_section (tenant_id, campus_id, session_id, class_level_id, name, capacity)
values (:'ta', :'ca', :'session_a', :'class1_a', '1-A', 40) returning id as sec_a \gset
insert into public.class_section (tenant_id, campus_id, session_id, class_level_id, name, capacity)
values (:'tb', :'cb', :'session_b', :'class1_b', '1-A', 40) returning id as sec_b \gset
insert into public.enrolment (tenant_id, campus_id, session_id, student_id, class_level_id, section_id) values
  (:'ta', :'ca', :'session_a', :'stu1', :'class1_a', :'sec_a'),
  (:'ta', :'ca', :'session_a', :'stu2', :'class1_a', :'sec_a'),
  (:'ta', :'ca', :'session_a', :'stu3', :'class1_a', :'sec_a'),
  (:'tb', :'cb', :'session_b', :'stu_b', :'class1_b', :'sec_b');
insert into public.guardian (id, tenant_id, auth_user_id, name_en, phone_e164)
values (:'guardian_a', :'ta', :'parent_a', 'Parent A', '+923005557001');
insert into public.student_guardian (tenant_id, student_id, guardian_id, relationship, is_primary, receives_billing)
values (:'ta', :'stu1', :'guardian_a', 'father', true, true);
insert into public.message_template (tenant_id, name, audience_entity, category)
values (:'tb', 'B template', 'student', 'general') returning id as template_b \gset

-- ═══ shape ═══════════════════════════════════════════════════════════════════
create temporary table _fn (name text) on commit drop;
insert into _fn values ('create_circular'), ('create_message_template'), ('add_message_template_version'),
  ('register_staff_with_pay'), ('student_strength_report'), ('likely_duplicate_students'),
  ('fn_report_builder_catalog'), ('mark_circulars_read'), ('billable_mess_days_many'),
  ('custom_role_holder_counts'), ('portal_challan_payloads'), ('user_accounts_in_scope');
grant select on _fn to authenticated;
select is((select count(*)::int from pg_proc p join _fn f on f.name = p.proname where p.pronamespace = 'public'::regnamespace), 12,
  'the twelve functions exist');
select is((select count(*)::int from pg_proc p join _fn f on f.name = p.proname where p.pronamespace = 'public'::regnamespace
            and (p.prosecdef or has_function_privilege('anon', p.oid, 'execute') or not has_function_privilege('authenticated', p.oid, 'execute'))), 0,
  'none runs with full rights, none is open to visitors, all are open to signed-in users');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'owner_a', 'tenant_id', :'ta', 'app_role', 'owner', 'campus_ids', json_build_array(:'ca'))::text, true);

-- ═══ ARCH-07: circular, attachments and audience together ════════════════════
select public.create_circular('Sports day', 'Body', null, :'ca', null, null, 'published',
  jsonb_build_array(
    jsonb_build_object('storage_path', :'ta' || '/one.pdf', 'file_name', 'one.pdf', 'mime_type', 'application/pdf', 'size_bytes', 1000),
    jsonb_build_object('storage_path', :'ta' || '/two.pdf', 'file_name', 'two.pdf', 'mime_type', 'application/pdf', 'size_bytes', 2000)),
  array[:'segment_a']::uuid[]) as circ1 \gset
select is((select status from public.circular where id = :'circ1'), 'published', 'ARCH-07: a circular is saved as asked');
select is((select count(*)::int from public.circular_attachment where circular_id = :'circ1'), 2, 'with both attachments');
select is((select count(*)::int from public.circular_audience where circular_id = :'circ1'), 1, 'and its audience');
select is((select created_by from public.circular where id = :'circ1'), :'owner_a'::uuid, 'recorded against the person who saved it');

select throws_ok(
  format($$ select public.create_circular('Leaky', 'Body', null, %L, null, null, 'published', '[]'::jsonb, array[%L]::uuid[]) $$, :'ca', :'segment_b'),
  '42501', null, 'an audience from another school is refused');
select throws_like(
  format($$ select public.create_circular('Six files', 'Body', null, %L, null, null, 'draft',
    (select jsonb_agg(jsonb_build_object('storage_path', 'x/' || g || '.pdf', 'file_name', g || '.pdf', 'mime_type', 'application/pdf', 'size_bytes', 10)) from generate_series(1, 6) g)) $$, :'ca'),
  '%MAX_ATTACHMENTS_EXCEEDED%', 'a sixth attachment is refused');
select throws_ok(
  format($$ select public.create_circular('Archived', 'Body', null, %L, null, null, 'archived') $$, :'ca'),
  '22023', null, 'a new circular can only be a draft or published');
select public.create_circular('Broadcast', 'Body', null, :'ca', null, null, 'published') as circ2 \gset

-- ═══ ARCH-07: template and first version together ════════════════════════════
select public.create_message_template('Absent note', 'student', 'Dear parent, your child was absent.') as tpl \gset
select is((select count(*)::int from public.message_template_version v where v.template_id = (:'tpl'::jsonb ->> 'template_id')::uuid and v.version_no = 1 and not v.is_published), 1,
  'ARCH-07: a template is saved with its first version, as a draft');
select is((select v.id from public.message_template_version v where v.template_id = (:'tpl'::jsonb ->> 'template_id')::uuid), (:'tpl'::jsonb ->> 'version_id')::uuid,
  'and the answer names that version');
select throws_ok(
  $$ select public.create_message_template('Bad encoding', 'student', 'Body', 'general', null, null, 'morse') $$,
  '23514', null, 'a version the database refuses stops the whole save');
select throws_ok(
  $$ select public.create_message_template('  ', 'student', 'Body') $$,
  '22023', null, 'a template needs a name');
select is((public.add_message_template_version((:'tpl'::jsonb ->> 'template_id')::uuid, 'Second text') ->> 'version_no')::int, 2, 'the next version is number 2');
select is((public.add_message_template_version((:'tpl'::jsonb ->> 'template_id')::uuid, 'Third text', null, 'auto', 'transactional', 'Shorter') ->> 'version_no')::int, 3, 'then number 3');
select is((select change_summary from public.message_template_version v where v.template_id = (:'tpl'::jsonb ->> 'template_id')::uuid and v.version_no = 2), 'Version 2',
  'a version saved without a note is labelled with its number');
select throws_ok(
  format($$ select public.add_message_template_version(%L, 'Sneaky') $$, :'template_b'),
  'P0002', 'TEMPLATE_NOT_FOUND', 'another school''s template cannot be given a version');

-- ═══ ARCH-07: staff record, salary and contract together ═════════════════════
select public.register_staff_with_pay(:'ca', 'Bilal Ahmed', 'male', '35202-1111111-1', '1990-01-01', '2026-08-01', '03001112223',
  'subject_teacher', 'permanent', null, 5000000, 30::smallint) as staff1 \gset
select is(:'staff1'::jsonb ->> 'pay', 'saved', 'ARCH-07: the owner''s import row saves the salary');
select is((select basic_paisa from public.employee_salary_structure where staff_id = (:'staff1'::jsonb ->> 'staff_id')::uuid), 5000000::bigint,
  'the salary is on the staff record');
select is((select count(*)::int from public.staff_contract where staff_id = (:'staff1'::jsonb ->> 'staff_id')::uuid and start_date = '2026-08-01'), 1,
  'and so is the contract');
select throws_ok(
  format($$ select public.register_staff_with_pay(%L, 'Half Saved', 'male', '35202-2222222-1', '1990-01-01', '2026-08-01', '03001112224', 'subject_teacher', 'permanent', null, -5, 30::smallint) $$, :'ca'),
  '22023', 'SALARY_INVALID', 'a row whose salary cannot be saved is refused');
select public.register_staff_with_pay(:'ca', 'No Salary', 'female', '35202-3333333-2', '1991-01-01', '2026-08-01', '03001112225') as staff3 \gset
select is(:'staff3'::jsonb ->> 'pay', 'none', 'a row without a salary saves the staff record alone');

-- ═══ PERF-05: counted and paired in the database ═════════════════════════════
select is((select class_name || ' ' || section_name || ': ' || boys || ' boys, ' || girls || ' girls' from public.student_strength_report()),
  (select name_en from public.class_level where id = :'class1_a') || ' 1-A: 2 boys, 1 girls',
  'PERF-05: the strength report counts this school''s current students, and only this school''s');
select is((select string_agg(keep_gr || ' keeps, ' || dup_gr || ' repeats', '; ') from public.likely_duplicate_students()),
  'GR-10 keeps, GR-11 repeats', 'likely duplicates are paired inside one school, lowest GR number first, ignoring case and spaces');
select is((select count(*)::int from public.likely_duplicate_students(1)), 1, 'the limit is honoured');
select cmp_ok((select count(*)::int from public.fn_report_builder_catalog()), '>', 0, 'the report builder catalogue has datasets for the owner');
select is((select count(*)::int from public.fn_report_builder_catalog()), (select count(*)::int from public.fn_report_datasets()),
  'one row per dataset the role may use');
select is(
  (select jsonb_array_length(c.columns) from public.fn_report_builder_catalog() c order by c.dataset_key limit 1),
  (select count(*)::int from public.fn_report_columns((select d.dataset_key from public.fn_report_datasets() d order by d.dataset_key limit 1))),
  'each with exactly the columns the role may pick');

select is((select string_agg(kind, ',') from public.user_accounts_in_scope(array[:'teacher_a', :'teacher_b', :'owner_a']::uuid[])), 'staff',
  'accounts in scope: the school''s own teacher, not another school''s, not the caller');
select is((select holders from public.custom_role_holder_counts(array[gen_random_uuid()])), 0, 'a role nobody holds counts zero');
select is((select count(*)::int from public.portal_challan_payloads(array[gen_random_uuid(), gen_random_uuid()])), 0,
  'a challan that is not the caller''s to see is left out, without an error');
select throws_ok(
  $$ select count(*) from public.portal_challan_payloads((select array_agg(gen_random_uuid()) from generate_series(1, 1001))) $$,
  '22023', null, 'a print run is capped');
select is((select days from public.billable_mess_days_many(array[:'stu1']::uuid[], '2026-12-01')), public.billable_mess_days(:'stu1', '2026-12-01'),
  'mess days for many students match the single answer');
select throws_ok(
  format($$ select * from public.billable_mess_days_many(array[%L]::uuid[], '2026-12-01') $$, :'stu_b'),
  'P0002', 'STUDENT_NOT_FOUND', 'and another school''s student is still not found');

-- ═══ the principal registers staff but does not set salaries ═════════════════
select set_config('request.jwt.claims', json_build_object('sub', :'principal_a', 'tenant_id', :'ta', 'app_role', 'principal', 'campus_ids', json_build_array(:'ca'))::text, true);
select public.register_staff_with_pay(:'ca', 'Principal Row', 'male', '35202-4444444-1', '1992-01-01', '2026-08-01', '03001112226',
  'subject_teacher', 'permanent', null, 4000000, 30::smallint) as staff4 \gset
select is(:'staff4'::jsonb ->> 'pay', 'skipped_role', 'a principal''s import row saves the staff record and says the salary was skipped');

-- ═══ a teacher and a parent ══════════════════════════════════════════════════
select set_config('request.jwt.claims', json_build_object('sub', :'teacher_a', 'tenant_id', :'ta', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'ca'))::text, true);
select is(public.mark_circulars_read(array[:'circ2']::uuid[]), 0, 'someone who is not a guardian records no read receipt, and gets no error');
select throws_ok(
  format($$ select public.register_staff_with_pay(%L, 'By Teacher', 'male', '35202-5555555-1', '1990-01-01', '2026-08-01', '03001112227') $$, :'ca'),
  '42501', null, 'a teacher cannot register staff through the import function');

select set_config('request.jwt.claims', json_build_object('sub', :'parent_a', 'tenant_id', :'ta', 'app_role', 'parent', 'campus_ids', json_build_array(:'ca'))::text, true);
select is(public.mark_circulars_read(array[:'circ2', gen_random_uuid()]::uuid[]), 1,
  'PERF-05: a parent marks the circulars on the page read in one call; an unknown one is skipped');
select throws_ok(
  format($$ select public.create_circular('By parent', 'Body', null, %L) $$, :'ca'),
  '42501', null, 'a parent cannot create a circular');
select throws_ok(
  $$ select public.create_message_template('By parent', 'student', 'Body') $$,
  '42501', null, 'nor a message template');
select is((select sum(boys + girls)::int from public.student_strength_report()), 1,
  'and the strength report, called directly by a parent, counts their own child and no one else');
reset role;

-- ═══ nothing half-saved is left behind ═══════════════════════════════════════
select is((select count(*)::int from public.circular where title in ('Leaky', 'Six files', 'Archived', 'By parent')), 0,
  'ARCH-07: a refused circular leaves no row behind');
select is((select count(*)::int from public.message_template where name in ('Bad encoding', 'By parent')), 0,
  'ARCH-07: a refused template leaves no row behind');
select is((select count(*)::int from public.staff where full_name in ('Half Saved', 'By Teacher')), 0,
  'ARCH-07: a staff row whose salary could not be saved is not there at all');
select is((select count(*)::int from public.employee_salary_structure s join public.staff st on st.id = s.staff_id where st.full_name in ('Principal Row', 'No Salary')), 0,
  'and no salary was written for the rows that had none or were skipped');
select is((select count(*)::int from public.circular_read_receipt where circular_id = :'circ2' and guardian_id = :'guardian_a'), 1,
  'the parent''s read receipt is recorded once');

select * from finish();
rollback;
