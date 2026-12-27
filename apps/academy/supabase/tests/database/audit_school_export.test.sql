-- Audit step 3.30 (HR-16): the school data export holds every table of a school's records, every
-- id in it resolves inside it, no secret column leaves, and the readable files carry names.
begin;
select plan(44);

select public.provision_tenant('test-sx-a', 'Export School A', 'owner@sxa.test');
select public.provision_tenant('test-sx-b', 'Export School B', 'owner@sxb.test');
select id as a_tenant from public.tenant where slug = 'test-sx-a' \gset
select id as b_tenant from public.tenant where slug = 'test-sx-b' \gset
select id as a_campus from public.campus where tenant_id = :'a_tenant' \gset
select id as b_campus from public.campus where tenant_id = :'b_tenant' \gset
select id as a_session from public.academic_session where tenant_id = :'a_tenant' \gset
select id as a_class from public.class_level where tenant_id = :'a_tenant' and code = '1' \gset
select name_en as a_class_name from public.class_level where id = :'a_class' \gset
select id as a_owner_role from public.role where tenant_id = :'a_tenant' and code = 'owner' and deleted_at is null \gset
select id as a_teacher_role from public.role where tenant_id = :'a_tenant' and code = 'principal' and deleted_at is null \gset
select id as b_owner_role from public.role where tenant_id = :'b_tenant' and code = 'owner' and deleted_at is null \gset

select gen_random_uuid() as a_owner \gset
select gen_random_uuid() as a_teacher \gset
select gen_random_uuid() as b_owner \gset
insert into auth.users (id, email, aud, role, encrypted_password) values
  (:'a_owner', 'o@sxa.test', 'authenticated', 'authenticated', 'x'), (:'a_teacher', 't@sxa.test', 'authenticated', 'authenticated', 'x'),
  (:'b_owner', 'o@sxb.test', 'authenticated', 'authenticated', 'x');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'a_owner', :'a_tenant', 'owner', 'Owner A'), (:'a_teacher', :'a_tenant', 'principal', 'Principal A'), (:'b_owner', :'b_tenant', 'owner', 'Owner B');

-- School A: two students in class 1 section Rose, a guardian, a day of attendance, a member of staff, a device.
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'a_owner', 'tenant_id', :'a_tenant', 'app_role', 'owner', 'role_id', :'a_owner_role', 'campus_ids', json_build_array(:'a_campus'))::text, true);
select public.create_section(:'a_campus'::uuid, :'a_session'::uuid, :'a_class'::uuid, 'Rose', 40) as a_section \gset
select public.create_student(:'a_campus'::uuid, 'Ayesha Ahmed', '2015-01-01'::date, 'female') as s1 \gset
select public.enrol_student(:'a_section'::uuid, :'s1'::uuid) as e1 \gset
select public.create_student(:'a_campus'::uuid, 'Bilal Khan', '2015-02-02'::date, 'male') as s2 \gset
select public.enrol_student(:'a_section'::uuid, :'s2'::uuid) as e2 \gset
select device_id as a_dev from public.register_biometric_device(:'a_campus'::uuid, 'SX-0001', 'Gate') \gset
reset role;
select gr_number as s1_gr from public.student where id = :'s1' \gset
insert into public.guardian (tenant_id, name_en, name_ur, phone_e164, cnic) values (:'a_tenant', 'Ahmed Ali', 'احمد علی', '+923001230001', '35202-1111111-1') returning id as g1 \gset
insert into public.student_guardian (tenant_id, student_id, guardian_id, relationship, is_primary, receives_billing) values (:'a_tenant', :'s1', :'g1', 'father', true, true);
insert into public.attendance_day (tenant_id, campus_id, session_id, section_id, enrolment_id, attendance_date, status, source) values
  (:'a_tenant', :'a_campus', :'a_session', :'a_section', :'e1', current_date - 3, 'present', 'web'),
  (:'a_tenant', :'a_campus', :'a_session', :'a_section', :'e2', current_date - 3, 'absent', 'web');
insert into public.designation (tenant_id, code, name_en) values (:'a_tenant', 'SX-T', 'Senior Teacher') returning id as a_desig \gset
insert into public.staff (tenant_id, campus_id, employee_code, cnic, gender, full_name, designation_id) values
  (:'a_tenant', :'a_campus', 'SX1', '35202-7777777-7', 'female', 'Sana Tariq', :'a_desig') returning id as a_staff \gset
insert into public.staff_private_contact (staff_id, mobile) values (:'a_staff', '+923004440001');
-- School B: one student and one member of staff, which must never appear in A's archive.
insert into public.student (tenant_id, campus_id, gr_number, name_en, dob, gender) values (:'b_tenant', :'b_campus', 'SXB1', 'Other School Child', '2014-01-01', 'male');
insert into public.staff (tenant_id, campus_id, employee_code, cnic, gender, full_name) values (:'b_tenant', :'b_campus', 'SXB-S1', '35202-8888888-8', 'male', 'Other School Teacher') returning id as b_staff \gset
insert into public.staff_private_contact (staff_id, mobile) values (:'b_staff', '+923005550002');

-- ── the two lists cover every table ───────────────────────────────────────
select is(
  (select coalesce(string_agg(c.relname, ', ' order by c.relname), '')
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
      and not exists (select 1 from public.tenant_export_source s where s.folder = 'data' and s.source_table = 'public.' || c.relname)
      and not exists (select 1 from public.tenant_export_exclusion x where x.source_table = c.relname)),
  '', 'HR-16: every table is either exported or on the left-out list with a reason (a new table: add it to one of them)');
select is(
  (select coalesce(string_agg(x.source_table, ', '), '') from public.tenant_export_exclusion x
    where exists (select 1 from public.tenant_export_source s where s.source_table = 'public.' || x.source_table)),
  '', 'no table is on both lists');
select is(
  (select coalesce(string_agg(s.source_table, ', '), '') from public.tenant_export_source s where to_regclass(s.source_table) is null)
  || (select coalesce(string_agg(x.source_table, ', '), '') from public.tenant_export_exclusion x where to_regclass('public.' || x.source_table) is null),
  '', 'and neither list names a table that does not exist');
select ok((select count(*) from public.tenant_export_source where folder = 'data') >= 440, 'more than four hundred tables of records are exported (there were ten)');
select is((select count(*)::int from public.tenant_export_source where folder = 'readable'), 14, 'with fourteen files for people beside them');
select is(
  (select count(*)::int from public.tenant_export_source where folder = 'data'
     and table_key in ('staff', 'staff_attendance', 'payroll_run', 'payroll_run_line', 'payslip', 'leave_application', 'staff_contract', 'employee_salary_structure',
                       'exam_term', 'exam_subject', 'mark_entry', 'subject_result', 'annual_result', 'report_card',
                       'attendance_day', 'attendance_period', 'exam_attendance', 'class_level', 'class_section', 'academic_session', 'subject', 'fee_head', 'fee_challan_line', 'fee_payment_allocation')),
  24, 'HR-16: HR, payroll, exams, results, every kind of attendance, and the tables ids point to are all in');

-- ── every id resolves inside the archive ──────────────────────────────────
select is(
  (select coalesce(string_agg(distinct con.conrelid::regclass::text || ' -> ' || con.confrelid::regclass::text, ', '), '')
     from pg_constraint con
     join pg_class c on c.oid = con.conrelid join pg_namespace n on n.oid = c.relnamespace
     join pg_class r on r.oid = con.confrelid join pg_namespace rn on rn.oid = r.relnamespace
    where con.contype = 'f' and n.nspname = 'public' and rn.nspname = 'public'
      and exists (select 1 from public.tenant_export_source s where s.source_table = 'public.' || c.relname)
      and not exists (select 1 from public.tenant_export_source s where s.source_table = 'public.' || r.relname)
      and not exists (select 1 from public.tenant_export_exclusion x where x.source_table = r.relname and x.reason = 'platform')),
  '', 'HR-16: an exported table points only to exported tables, or to the application''s own fixed lists');

-- ── no secret leaves ──────────────────────────────────────────────────────
select is(
  (select coalesce(string_agg(t.table_key || '.' || col, ', ' order by t.table_key, col), '')
     from public.tenant_export_tables() t cross join lateral unnest(t.columns) col
    where col ~ '(secret|password|passcode|otp|api_key|key_hash|token_hash|credential)'
      and (t.table_key, col) not in (('student_portal_account', 'must_change_password'))),
  '', 'no exported column is a secret, a password, a key or a one-time code');
select is((select count(*)::int from public.tenant_export_tables() where table_key = 'biometric_device' and 'api_key_hash' = any (columns)), 0, 'a device''s key is not exported, even hashed');
select is((select count(*)::int from public.tenant_export_tables() where table_key = 'student_portal_account' and 'initial_password' = any (columns)), 0, 'nor a student''s initial password');
select is(
  (select count(*)::int from public.tenant_export_source
    where table_key in ('transport_gps_credential', 'comm_provider_credential', 'payment_gateway_config', 'otp_attempt', 'login_attempt', 'password_reset_request',
                        'guardian_invite', 'tenant_invitation', 'guardian_ics_token', 'certificate_share_link', 'asset_custody_otp')),
  0, 'tables of keys, links and one-time codes are not exported at all');
select is((select reason from public.tenant_export_exclusion where source_table = 'audit_log'), 'own_export', 'the audit trail is left out because it has its own export');

-- ── who may call what ─────────────────────────────────────────────────────
select is(has_function_privilege('authenticated', 'public.tenant_export_rows(uuid,text,int,text)', 'execute'), false, 'a signed-in user cannot read export rows');
select is(has_function_privilege('authenticated', 'public.tenant_export_nonempty(uuid)', 'execute'), false, 'nor ask which tables hold rows');
select is(has_function_privilege('authenticated', 'public.tenant_export_tables()', 'execute'), false, 'nor list the export');
select is(has_function_privilege('anon', 'public.tenant_export_page(uuid,text,int,int)', 'execute'), false, 'and a visitor none of it');
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'app' and c.relkind = 'v' and c.relname like 'export\_%'
      and (has_table_privilege('authenticated', c.oid, 'select') or has_table_privilege('anon', c.oid, 'select'))),
  0, 'the readable views cannot be read by a signed-in user or a visitor');
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'a_teacher', 'tenant_id', :'a_tenant', 'app_role', 'principal', 'role_id', :'a_teacher_role', 'campus_ids', json_build_array(:'a_campus'))::text, true);
select is((select count(*)::int from public.tenant_export_source), 0, 'a principal, who may not export, cannot read how the export is built');
select is((select count(*)::int from public.tenant_export_exclusion), 0, 'nor what it leaves out');
select set_config('request.jwt.claims', json_build_object('sub', :'a_owner', 'tenant_id', :'a_tenant', 'app_role', 'owner', 'role_id', :'a_owner_role', 'campus_ids', json_build_array(:'a_campus'))::text, true);
select ok((select count(*) from public.tenant_export_source) > 400, 'the owner, who may export, can');
select public.request_tenant_export() as req \gset
reset role;
update public.data_export_request set status = 'running', started_at = now(), attempts = 1 where id = :'req';

-- ── every source reads, for the school of the request only ────────────────
create temp table sx_read (table_key text primary key, err text);
do $$
declare
  v record;
  v_req uuid := (select id from public.data_export_request order by created_at desc limit 1);
  v_out jsonb;
begin
  for v in select table_key, key_column from public.tenant_export_tables() loop
    begin
      perform public.tenant_export_page(v_req, v.table_key, 0, 5);
      if v.key_column is not null then
        v_out := public.tenant_export_rows(v_req, v.table_key, 5);
        if v_out ->> 'last' is not null then
          perform public.tenant_export_rows(v_req, v.table_key, 5, v_out ->> 'last');
        end if;
      end if;
      insert into sx_read values (v.table_key, null);
    exception when others then
      insert into sx_read values (v.table_key, sqlerrm);
    end;
  end loop;
end;
$$;
select is((select coalesce(string_agg(table_key || ': ' || err, '; '), '') from sx_read where err is not null), '', 'every one of the sources can be read, by offset and by key');
select is((select count(*)::int from sx_read), (select count(*)::int from public.tenant_export_source), 'all of them were tried');

select is(jsonb_array_length(public.tenant_export_page(:'req'::uuid, 'student', 0, 100)), 2, 'data/student.csv holds this school''s two students');
select is((select count(*)::int from jsonb_array_elements(public.tenant_export_page(:'req'::uuid, 'student', 0, 100)) x where x ->> 'gr_number' = 'SXB1'), 0, 'and not the other school''s');
select is(jsonb_array_length(public.tenant_export_page(:'req'::uuid, 'tenant', 0, 100)), 1, 'data/tenant.csv holds one row: this school');
select is((select x ->> 'slug' from jsonb_array_elements(public.tenant_export_page(:'req'::uuid, 'tenant', 0, 100)) x), 'test-sx-a', 'its own');
-- a table with no tenant_id of its own is the school's through its parent
select is(jsonb_array_length(public.tenant_export_rows(:'req'::uuid, 'staff_private_contact', 100) -> 'rows'), 1, 'a table with no school column gives this school''s rows');
select is((select x ->> 'mobile' from jsonb_array_elements(public.tenant_export_rows(:'req'::uuid, 'staff_private_contact', 100) -> 'rows') x), '+923004440001', 'and only this school''s');
select ok(jsonb_array_length(public.tenant_export_page(:'req'::uuid, 'role_permission', 0, 5000)) > 0, 'role permissions come through their role');
select is(
  (select count(*)::int from jsonb_array_elements(public.tenant_export_page(:'req'::uuid, 'role_permission', 0, 5000)) x
    where (x ->> 'role_id')::uuid not in (select id from public.role where tenant_id = :'a_tenant')),
  0, 'and none of another school''s roles');
select ok(not (public.tenant_export_page(:'req'::uuid, 'biometric_device', 0, 10) -> 0) ? 'api_key_hash', 'the device row comes without its key');
select is((public.tenant_export_page(:'req'::uuid, 'biometric_device', 0, 10) -> 0) ->> 'device_serial', 'SX-0001', 'and with the rest of it');

-- reading by key: a page after the last id, no row twice, no row missed
select public.tenant_export_rows(:'req'::uuid, 'student', 1) as page1 \gset
select is(jsonb_array_length(:'page1'::jsonb -> 'rows'), 1, 'by key: the first page holds one row when asked for one');
select is(:'page1'::jsonb ->> 'last', (select min(id::text) from public.student where tenant_id = :'a_tenant'), 'and names the id to continue after');
select is((public.tenant_export_rows(:'req'::uuid, 'student', 1, :'page1'::jsonb ->> 'last') -> 'rows' -> 0) ->> 'id', (select max(id::text) from public.student where tenant_id = :'a_tenant'), 'the next page is the row after it');
select is(public.tenant_export_rows(:'req'::uuid, 'student', 5, (select max(id::text) from public.student where tenant_id = :'a_tenant')) ->> 'last', null, 'and after the last row there is nothing');
select throws_ok(format($$ select public.tenant_export_rows(%L, 'student_guardian', 5) $$, :'req'), 'EXPORT_TABLE_NO_KEY', 'a table with no single key is read by offset');

-- which tables hold rows
select ok(public.tenant_export_nonempty(:'req'::uuid) @> array['student', 'guardian', 'student_guardian', 'enrolment', 'attendance_day', 'staff', 'staff_private_contact', 'tenant', 'readable_students'],
  'the tables that hold rows for the school are named');
select ok(not public.tenant_export_nonempty(:'req'::uuid) && array['mark_entry', 'payroll_run_line', 'hostel_room'], 'and the ones that hold none are not');

-- ── readable: names in place of ids ───────────────────────────────────────
select is(
  (select (x ->> 'class') || '/' || (x ->> 'section') || '/' || (x ->> 'guardian') || '/' || (x ->> 'guardian_relationship')
     from jsonb_array_elements(public.tenant_export_page(:'req'::uuid, 'readable_students', 0, 100)) x where x ->> 'gr_number' = :'s1_gr'),
  :'a_class_name' || '/Rose/Ahmed Ali/father', 'HR-16: readable/students.csv gives the class, the section and the guardian by name');
select is(
  (select count(*)::int from public.tenant_export_tables() t cross join lateral unnest(t.columns) col where t.folder = 'readable' and col in ('tenant_id', 'record_id')),
  0, 'a readable file has no id columns of its own');
select is(
  (select string_agg((x ->> 'student') || '=' || (x ->> 'status') || '@' || (x ->> 'class') || ' ' || (x ->> 'section'), ', ' order by x ->> 'student')
     from jsonb_array_elements(public.tenant_export_rows(:'req'::uuid, 'readable_attendance', 100) -> 'rows') x),
  'Ayesha Ahmed=present@' || :'a_class_name' || ' Rose, Bilal Khan=absent@' || :'a_class_name' || ' Rose', 'readable/attendance.csv names the student, the class and the section');
select is(
  (select (x ->> 'name') || '/' || (x ->> 'designation') || '/' || (x ->> 'mobile') from jsonb_array_elements(public.tenant_export_page(:'req'::uuid, 'readable_staff', 0, 100)) x),
  'Sana Tariq/Senior Teacher/+923004440001', 'readable/staff.csv names the designation and carries the mobile number, and holds only this school''s staff');
select is(
  (select (x ->> 'student') || '/' || (x ->> 'guardian') || '/' || (x ->> 'phone') from jsonb_array_elements(public.tenant_export_page(:'req'::uuid, 'readable_guardians', 0, 100)) x),
  'Ayesha Ahmed/Ahmed Ali/+923001230001', 'readable/guardians.csv pairs each guardian with the student');

select * from finish();
rollback;
