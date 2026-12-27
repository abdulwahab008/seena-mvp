-- Audit step 3.35 (DB-05, DB-08, DB-13, DB-14, DB-17): the shape of the database, kept by test.
--
-- What to do when one of these fails after your migration:
--   * "a helper once per row": write (select app.auth_tenant_id()) in the policy, not app.auth_tenant_id().
--     For a helper that returns a list: = any ((select app.auth_campus_ids())::uuid[]).
--   * "repeats another index": the table already has an index on exactly those columns. Drop yours.
--   * "view without security_invoker": create the view "with (security_invoker = true)".
--   * "table without a school column": add tenant_id, or add the table to the list below with the
--     parent it reaches its school through, or as 'shared' if it holds nothing that belongs to a school.
begin;
select plan(27);

-- ═══ DB-13: no policy asks who the caller is once per row ════════════════════
create temporary table _helper on commit drop as
select string_agg(n.nspname || '\.' || p.proname, '|' order by length(p.proname) desc, p.proname) as names
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname in ('app', 'auth') and p.pronargs = 0 and p.prokind = 'f' and not p.proretset
   and p.provolatile in ('s', 'i');

select is(
  (select coalesce(string_agg(pol.schemaname || '.' || pol.tablename || ': ' || pol.policyname, ', ' order by 1), '')
     from pg_policies pol, _helper h
    where pol.schemaname in ('public', 'storage')
      and regexp_replace(coalesce(pol.qual, '') || ' ' || coalesce(pol.with_check, ''),
                         '\(\s*SELECT ((?:' || h.names || '))\(\) AS [a-z_0-9]+\)', '', 'g')
          ~ ('\m(' || h.names || ')\(\)')),
  '', 'DB-13: no policy on the app''s tables or the file store calls a helper once per row');

select cmp_ok((select count(*)::int from pg_policies where schemaname in ('public', 'storage')
                 and (coalesce(qual, '') || coalesce(with_check, '')) ~ 'SELECT app\.auth_tenant_id\(\) AS'),
  '>', 500, 'the wrapped form is what the policies use');

-- The rewrite kept the rules: a member of staff still reads their own school's rows and no one else's.
select public.provision_tenant('test-shape-a', 'Shape A', 'owner@shapea.test');
select public.provision_tenant('test-shape-b', 'Shape B', 'owner@shapeb.test');
select id as ta from public.tenant where slug = 'test-shape-a' \gset
select id as tb from public.tenant where slug = 'test-shape-b' \gset
select id as ca from public.campus where tenant_id = :'ta' \gset
select id as cb from public.campus where tenant_id = :'tb' \gset
select gen_random_uuid() as owner_a \gset
select gen_random_uuid() as teacher_a \gset
select gen_random_uuid() as manager_a \gset
select gen_random_uuid() as parent_a \gset
insert into auth.users (id, email, aud, role, encrypted_password) values
  (:'owner_a', 'o@shapea.test', 'authenticated', 'authenticated', 'x'),
  (:'teacher_a', 't@shapea.test', 'authenticated', 'authenticated', 'x'),
  (:'manager_a', 'm@shapea.test', 'authenticated', 'authenticated', 'x'),
  (:'parent_a', 'p@shapea.test', 'authenticated', 'authenticated', 'x');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_a', :'ta', 'owner', 'Owner A'), (:'teacher_a', :'ta', 'subject_teacher', 'Teacher A'),
  (:'manager_a', :'ta', 'transport_manager', 'Manager A'), (:'parent_a', :'ta', 'parent', 'Parent A');
insert into public.curriculum_stage (tenant_id, name) values (:'ta', 'Shape Stage A'), (:'tb', 'Shape Stage B');
insert into public.transport_crew (tenant_id, campus_id, full_name, crew_role, phone, cnic)
values (:'ta', :'ca', 'Helper One', 'conductor', '+923001234567', '35202-1234567-1') returning id as crew_a \gset
insert into public.transport_crew (tenant_id, campus_id, full_name, crew_role, phone, cnic)
values (:'tb', :'cb', 'Helper Two', 'conductor', '+923001234568', '35202-7654321-1') returning id as crew_b \gset

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'teacher_a', 'tenant_id', :'ta', 'app_role', 'subject_teacher', 'campus_ids', json_build_array(:'ca'))::text, true);
select is((select string_agg(name, ',' order by name) from public.curriculum_stage where name like 'Shape Stage%'),
  'Shape Stage A', 'a rewritten read policy still shows a school its own rows only');

-- ═══ DB-17: the masked crew views are read-only ══════════════════════════════
select is((select cnic from public.v_transport_crew_public where id = :'crew_a'), '35202-xxxxxxx-1',
  'a teacher still sees the crew of their campus, CNIC masked');
select is((select count(*)::int from public.v_transport_crew_public where id = :'crew_b'), 0,
  'and not the crew of another school');
select is((select count(*)::int from public.transport_crew), 0,
  'the crew table itself stays closed to a teacher');
select throws_ok(
  format($$ update public.v_transport_crew_public set phone = '+920000000000' where id = %L $$, :'crew_a'),
  '42501', null, 'DB-17: a teacher cannot change a crew record through the masked view');
select throws_ok(
  format($$ delete from public.v_transport_crew_public where id = %L $$, :'crew_a'),
  '42501', null, 'DB-17: nor delete one');
select throws_ok(
  format($$ insert into public.v_transport_crew_public (tenant_id, campus_id, full_name, crew_role, phone) values (%L, %L, 'Planted', 'conductor', '+923009999999') $$, :'ta', :'ca'),
  '42501', null, 'DB-17: nor add one');
select throws_ok(
  $$ update public.v_transport_route_crew set driver_name = 'x' $$,
  '55000', null, 'the route crew view joins several tables and cannot be written at all');
reset role;
select is((select phone from public.transport_crew where id = :'crew_a'), '+923001234567', 'the crew record is unchanged');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'parent_a', 'tenant_id', :'ta', 'app_role', 'parent', 'campus_ids', json_build_array(:'ca'))::text, true);
select is((select count(*)::int from public.v_transport_crew_public), 0, 'a parent sees no crew through the view');
reset role;

-- ═══ DB-14: views run with the caller's rights ═══════════════════════════════
select is(
  (select coalesce(string_agg(c.relname, ', ' order by c.relname), '')
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'v'
      and not coalesce((select option_value::boolean from pg_options_to_table(c.reloptions) where option_name = 'security_invoker'), false)),
  'v_transport_crew_public, v_transport_route_crew',
  'DB-14: every view runs with the caller''s rights, except the two masked crew views');
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname in ('v_transport_crew_public', 'v_transport_route_crew')
      and coalesce((select option_value::boolean from pg_options_to_table(c.reloptions) where option_name = 'security_barrier'), false)
      and has_table_privilege('authenticated', c.oid, 'select')
      and not has_table_privilege('authenticated', c.oid, 'insert')
      and not has_table_privilege('authenticated', c.oid, 'update')
      and not has_table_privilege('authenticated', c.oid, 'delete')
      and not has_table_privilege('anon', c.oid, 'select')),
  2, 'those two are barrier views, read-only for signed-in users and closed to visitors');
select is(
  (select coalesce(string_agg(c.relname, ', ' order by c.relname), '')
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('v', 'm') and has_table_privilege('anon', c.oid, 'select')),
  '', 'no view is readable without signing in');

-- ═══ DB-14: no index repeats another ═════════════════════════════════════════
select is(
  (select coalesce(string_agg(x.names, '; ' order by x.names), '')
     from (select string_agg(i.indexrelid::regclass::text, ' = ' order by i.indexrelid::regclass::text) as names
             from pg_index i join pg_class c on c.oid = i.indrelid join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public'
            group by i.indrelid, i.indkey::text, coalesce(i.indexprs::text, ''), coalesce(i.indpred::text, ''), i.indclass::text, i.indoption::text
           having count(*) > 1) x),
  '', 'DB-14: no index repeats another index of the same table, column for column');
select is(
  (select count(*)::int from pg_indexes where schemaname = 'public' and indexname in (
    'idx_class_level_tenant_ordinal', 'idx_staff_attendance_staff_date', 'idx_att_day_enrol_date', 'idx_att_lock_lookup',
    'idx_salary_structure_staff_validity', 'idx_payroll_run_campus_period', 'idx_employee_bank_detail_staff', 'idx_template_placeholder_entity',
    'idx_comm_channel_chain_tenant', 'idx_comm_opt_out_lookup', 'idx_circular_audience_lookup', 'idx_agg_campus_day_campus_day',
    'idx_syllabus_topic_unit', 'idx_appraisal_cycle_staff', 'idx_ptm_slot_lookup', 'idx_stop_route')),
  0, 'the sixteen repeated indexes are gone');
select is(
  (select count(*)::int from pg_constraint where connamespace = 'public'::regnamespace and conname in (
    'uq_class_level_tenant_ordinal', 'uq_attendance_day_enrolment_date', 'uq_attendance_lock_section_date',
    'ex_salary_structure_no_overlap', 'uq_appraisal_cycle_staff', 'uq_ptm_slot', 'uq_stop_seq')),
  7, 'and the constraints they sat next to are still there');

-- ═══ DB-05: the chosen foreign keys are indexed ══════════════════════════════
create temporary table _fk_index (indexname text, tablename text) on commit drop;
insert into _fk_index values
  ('idx_fk_guardian_auth_user_id', 'guardian'),
  ('idx_fk_attendance_day_section_id', 'attendance_day'),
  ('idx_fk_enrolment_section_id', 'enrolment'),
  ('idx_fk_enrolment_class_level_id', 'enrolment'),
  ('idx_fk_enrolment_previous_enrolment_id', 'enrolment'),
  ('idx_fk_subject_result_section_id', 'subject_result'),
  ('idx_fk_subject_result_exam_subject_id', 'subject_result'),
  ('idx_fk_annual_result_section_id', 'annual_result'),
  ('idx_fk_report_card_section_id', 'report_card'),
  ('idx_fk_result_position_section_id', 'result_position'),
  ('idx_fk_mark_entry_audit_section_id', 'mark_entry_audit'),
  ('idx_fk_mark_entry_audit_enrolment_id', 'mark_entry_audit'),
  ('idx_fk_timetable_slot_section_id', 'timetable_slot'),
  ('idx_fk_timetable_slot_timetable_version_id', 'timetable_slot'),
  ('idx_fk_timetable_slot_staff_id', 'timetable_slot'),
  ('idx_fk_section_membership_history_section_id', 'section_membership_history'),
  ('idx_fk_fee_challan_enrolment_id', 'fee_challan'),
  ('idx_fk_fee_challan_student_id', 'fee_challan'),
  ('idx_fk_behaviour_rating_enrolment_id', 'behaviour_rating'),
  ('idx_fk_report_card_batch_item_enrolment_id', 'report_card_batch_item'),
  ('idx_fk_session_rollover_decision_source_enrolment_id', 'session_rollover_decision'),
  ('idx_fk_session_rollover_decision_new_enrolment_id', 'session_rollover_decision'),
  ('idx_fk_session_rollover_decision_student_id', 'session_rollover_decision'),
  ('idx_fk_gr_ledger_student_id', 'gr_ledger'),
  ('idx_fk_live_class_attendance_student_id', 'live_class_attendance'),
  ('idx_fk_teacher_remark_notification_student_id', 'teacher_remark_notification'),
  ('idx_fk_homework_teacher_id', 'homework'),
  ('idx_fk_appraisal_staff_id', 'appraisal'),
  ('idx_fk_message_audience_snapshot_segment_id', 'message_audience_snapshot');
select is(
  (select coalesce(string_agg(f.indexname, ', ' order by f.indexname), '')
     from _fk_index f
    where not exists (
      select 1 from pg_index i join pg_class ic on ic.oid = i.indexrelid join pg_class tc on tc.oid = i.indrelid
       where ic.relname = f.indexname and tc.relname = f.tablename and i.indisvalid and i.indisready)),
  '', 'DB-05: the 29 foreign key indexes exist and are usable');
select ok(
  exists (select 1 from pg_index i join pg_class ic on ic.oid = i.indexrelid
           where ic.relname = 'idx_fk_guardian_auth_user_id' and pg_get_expr(i.indpred, i.indrelid) ilike '%auth_user_id IS NOT NULL%'),
  'the parent sign-in lookup has its index on guardian.auth_user_id');
select is(
  (select count(*)::int
     from pg_constraint fk
    where fk.contype = 'f' and fk.connamespace = 'public'::regnamespace
      and fk.conrelid in ('public.attendance_day'::regclass, 'public.subject_result'::regclass, 'public.fee_challan'::regclass, 'public.timetable_slot'::regclass, 'public.enrolment'::regclass)
      and fk.confrelid in ('public.class_section'::regclass, 'public.enrolment'::regclass, 'public.student'::regclass, 'public.timetable_version'::regclass, 'public.exam_subject'::regclass)
      and not exists (
        select 1 from pg_index i
         where i.indrelid = fk.conrelid and i.indisvalid
           and (i.indpred is null or pg_get_expr(i.indpred, i.indrelid) ~* ' IS NOT NULL\)?$')
           and (i.indkey::int2[])[0] = fk.conkey[1])),
  0, 'on the busiest tables every link to a section, enrolment, student, timetable version or exam subject has an index');

-- ═══ DB-08: tables without a school column are a known, named list ═══════════
create temporary table _no_school (tablename text primary key, kind text not null check (kind in ('child', 'shared')), via text not null) on commit drop;
insert into _no_school values
  ('admission_merit_snapshot', 'child', 'admission_application,admission_test_sitting'),
  ('application_no_counter', 'child', 'academic_session,campus'),
  ('asset_custody_otp', 'child', 'asset_custody'),
  ('audit_owner_only_table', 'shared', ''),
  ('audit_redacted_column', 'shared', ''),
  ('bank_file_format', 'shared', ''),
  ('bell_period', 'child', 'bell_template'),
  ('board_exam_form_error', 'child', 'board_exam_form_export,exam_registration'),
  ('board_export_row_error', 'child', 'board_export_run,student'),
  ('campus_bank_account', 'child', 'bank_mapping_profile,campus'),
  ('campus_event_override', 'child', 'campus,campus_event'),
  ('campus_setting', 'child', 'campus'),
  ('cash_denomination_count', 'child', 'cash_counter_session'),
  ('census_cell', 'child', 'census_return_run'),
  ('census_framework_spec', 'shared', ''),
  ('certificate_request_purpose', 'shared', ''),
  ('certificate_type_field_catalog', 'shared', ''),
  ('circular_attachment', 'child', 'circular'),
  ('circular_audience', 'child', 'circular,message_segment'),
  ('class_structure_preset', 'shared', ''),
  ('comm_provider', 'shared', ''),
  ('concession_award_document', 'child', 'app_user,concession_award'),
  ('consent_purpose', 'shared', ''),
  ('digest_report', 'shared', ''),
  ('employee_code_counter', 'child', 'campus'),
  ('enquiry_no_counter', 'child', 'academic_session,campus'),
  ('expense_head_campus', 'child', 'campus,expense_head'),
  ('feature_flag', 'shared', ''),
  ('fee_challan_batch_error', 'child', 'enrolment,fee_challan_batch'),
  ('fee_challan_line', 'child', 'fee_challan,fee_head'),
  ('fee_challan_pdf', 'child', 'fee_challan'),
  ('fee_increase_approval', 'child', 'app_user,fee_structure'),
  ('fee_job_run', 'shared', ''),
  ('fee_payment_allocation', 'child', 'fee_challan,fee_head,fee_payment'),
  ('fee_plan_line', 'child', 'app_user,fee_head,fee_plan'),
  ('fee_receipt_print_log', 'child', 'app_user,fee_receipt'),
  ('fee_structure_line', 'child', 'class_level,fee_head,fee_structure'),
  ('gr_ledger', 'child', 'app_user,campus,student'),
  ('guardian_otp_attempt', 'child', 'guardian'),
  ('import_row', 'child', 'enrolment,import_batch,student'),
  ('inv_sale_challan_link', 'child', 'fee_challan,inv_sale'),
  ('inv_stock_lock', 'child', 'inv_item,inv_store'),
  ('leave_approval_step', 'child', 'app_user,leave_application'),
  ('login_attempt', 'shared', ''),
  ('marketing_gallery_export_item', 'child', 'marketing_gallery_export,student'),
  ('message_attempt', 'child', 'message'),
  ('message_template_version', 'child', 'message_template'),
  ('metric_definition', 'shared', ''),
  ('otp_attempt', 'shared', ''),
  ('password_reset_request', 'shared', ''),
  ('payroll_adjustment', 'child', 'payroll_run_line'),
  ('payroll_run_line', 'child', 'payroll_run,staff'),
  ('payroll_run_line_component', 'child', 'salary_component'),
  ('permission', 'shared', ''),
  ('phi_access_log', 'child', 'app_user,student'),
  ('plan', 'shared', ''),
  ('plan_feature', 'shared', ''),
  ('platform_admin', 'shared', ''),
  ('platform_audit_log', 'shared', ''),
  ('provider_rate_card', 'shared', ''),
  ('report_card_batch_item', 'child', 'class_section,enrolment,report_card,report_card_batch'),
  ('report_dataset', 'shared', ''),
  ('report_pii_column', 'shared', ''),
  ('retention_bypass_tx', 'shared', ''),
  ('retention_purge_item', 'child', 'retention_purge_run'),
  ('role_permission', 'child', 'role'),
  ('roll_number_change_log', 'child', 'app_user,enrolment'),
  ('school_registration_request', 'shared', ''),
  ('section_membership_history', 'child', 'app_user,class_section,enrolment'),
  ('session_rollover_decision', 'child', 'class_level,class_section,enrolment,session_rollover_run,student'),
  ('staff_campus', 'child', 'campus,staff'),
  ('staff_contract_pay', 'child', 'staff_contract'),
  ('staff_loan_recovery', 'child', 'staff_loan'),
  ('staff_private_contact', 'child', 'staff'),
  ('storage_delete_queue', 'shared', ''),
  ('student_status_history', 'child', 'app_user,student'),
  ('student_status_transition', 'shared', ''),
  ('subject_board_code', 'child', 'subject'),
  ('tax_slab', 'shared', ''),
  ('tax_slab_version', 'shared', ''),
  ('template_placeholder', 'shared', ''),
  ('tenant', 'shared', ''),
  ('tenant_export_bucket_exclusion', 'shared', ''),
  ('tenant_export_exclusion', 'shared', ''),
  ('tenant_export_file_source', 'shared', ''),
  ('tenant_export_source', 'shared', ''),
  ('ticket_counter', 'child', 'campus');

create temporary table _actual on commit drop as
select c.oid, c.relname::text as tablename, c.relrowsecurity as rls
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
   and not exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped);

select is(
  (select coalesce(string_agg(a.tablename, ', ' order by a.tablename), '') from _actual a
    where not exists (select 1 from _no_school l where l.tablename = a.tablename)),
  '', 'DB-08: every table without a school column is on the named list');
select is(
  (select coalesce(string_agg(l.tablename, ', ' order by l.tablename), '') from _no_school l
    where not exists (select 1 from _actual a where a.tablename = l.tablename)),
  '', 'and the list names no table that has gone or gained the column');
select is(
  (select coalesce(string_agg(a.tablename, ', ' order by a.tablename), '') from _actual a
    where not a.rls or not exists (select 1 from pg_policy p where p.polrelid = a.oid)),
  '', 'each of them has row security on and at least one policy');
select is(
  (select coalesce(string_agg(a.tablename, ', ' order by a.tablename), '') from _actual a
    where has_table_privilege('anon', a.oid, 'select') or has_table_privilege('anon', a.oid, 'insert')),
  '', 'none of them is open to visitors');
-- A "child" row must really hang off a row that knows its school: a parent table with the column, or
-- another child on this list.
select is(
  (select coalesce(string_agg(l.tablename, ', ' order by l.tablename), '')
     from _no_school l join _actual a on a.tablename = l.tablename
    where l.kind = 'child'
      and not exists (
        select 1 from pg_constraint fk
         where fk.conrelid = a.oid and fk.contype = 'f'
           and (exists (select 1 from pg_attribute pa where pa.attrelid = fk.confrelid and pa.attname = 'tenant_id' and not pa.attisdropped)
                or exists (select 1 from _no_school l2 join _actual a2 on a2.tablename = l2.tablename
                            where a2.oid = fk.confrelid and l2.kind = 'child' and a2.oid <> a.oid)))),
  '', 'each child table is tied by a foreign key to a row that carries the school');
select is(
  (select coalesce(string_agg(l.tablename, ', ' order by l.tablename), '')
     from _no_school l join _actual a on a.tablename = l.tablename
    where l.kind = 'child'
      and exists (select 1 from unnest(string_to_array(l.via, ',')) v(parent)
                   where not exists (select 1 from pg_constraint fk where fk.conrelid = a.oid and fk.contype = 'f' and fk.confrelid::regclass::text = v.parent))),
  '', 'and the parents the list names are its real parents');

select * from finish();
rollback;
