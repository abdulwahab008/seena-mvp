-- Audit HR-16: the school data export carries the school's uploaded files, and only the school's.
begin;
select plan(43);

select public.provision_tenant('test-xf-a', 'Files School A', 'owner@xfa.test');
select public.provision_tenant('test-xf-b', 'Files School B', 'owner@xfb.test');
select id as a_tenant from public.tenant where slug = 'test-xf-a' \gset
select id as b_tenant from public.tenant where slug = 'test-xf-b' \gset
select id as a_campus from public.campus where tenant_id = :'a_tenant' \gset
select id as b_campus from public.campus where tenant_id = :'b_tenant' \gset
select id as a_owner_role from public.role where tenant_id = :'a_tenant' and code = 'owner' and deleted_at is null \gset
select id as a_principal_role from public.role where tenant_id = :'a_tenant' and code = 'principal' and deleted_at is null \gset
select id as b_owner_role from public.role where tenant_id = :'b_tenant' and code = 'owner' and deleted_at is null \gset

select gen_random_uuid() as a_owner \gset
select gen_random_uuid() as a_principal \gset
select gen_random_uuid() as b_owner \gset
insert into auth.users (id, email, aud, role, encrypted_password) values
  (:'a_owner', 'o@xfa.test', 'authenticated', 'authenticated', 'x'), (:'a_principal', 'p@xfa.test', 'authenticated', 'authenticated', 'x'),
  (:'b_owner', 'o@xfb.test', 'authenticated', 'authenticated', 'x');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'a_owner', :'a_tenant', 'owner', 'Owner A'), (:'a_principal', :'a_tenant', 'principal', 'Principal A'), (:'b_owner', :'b_tenant', 'owner', 'Owner B');

-- School A: a photograph in its folder, a photograph the store has lost, a staff paper filed
-- under the staff record, and two rows that name School B's files.
insert into public.staff (tenant_id, campus_id, employee_code, cnic, gender, full_name) values
  (:'a_tenant', :'a_campus', 'XF1', '35202-1212121-1', 'female', 'Sana Tariq') returning id as a_staff \gset
insert into public.staff (tenant_id, campus_id, employee_code, cnic, gender, full_name) values
  (:'b_tenant', :'b_campus', 'XFB1', '35202-3434343-3', 'male', 'Other Teacher') returning id as b_staff \gset
insert into public.student (tenant_id, campus_id, gr_number, name_en, dob, gender, photo_path) values
  (:'a_tenant', :'a_campus', 'XF-1', 'Ayesha', '2015-01-01', 'female', :'a_tenant' || '/' || :'a_campus' || '/ayesha.jpg'),
  (:'a_tenant', :'a_campus', 'XF-2', 'Bilal', '2015-01-01', 'male', :'a_tenant' || '/' || :'a_campus' || '/lost.jpg'),
  -- the same photograph named twice is one file
  (:'a_tenant', :'a_campus', 'XF-3', 'Ayesha twin', '2015-01-01', 'female', :'a_tenant' || '/' || :'a_campus' || '/ayesha.jpg'),
  -- a row of School A that names School B's photograph: never in A's archive
  (:'a_tenant', :'a_campus', 'XF-4', 'Borrowed', '2015-01-01', 'male', :'b_tenant' || '/' || :'b_campus' || '/b.jpg'),
  (:'b_tenant', :'b_campus', 'XFB-1', 'Other Child', '2015-01-01', 'male', :'b_tenant' || '/' || :'b_campus' || '/b.jpg');
insert into public.staff_document (tenant_id, label, staff_record_id, storage_path) values
  (:'a_tenant', 'Degree', :'a_staff', :'a_staff' || '/degree.pdf'),
  -- filed under another school's member of staff: not A's
  (:'a_tenant', 'Odd', :'a_staff', :'b_staff' || '/contract.pdf');
insert into storage.objects (bucket_id, name, owner, metadata) values
  ('student-photos', :'a_tenant' || '/' || :'a_campus' || '/ayesha.jpg', null, '{"size": 2048, "mimetype": "image/jpeg"}'),
  ('student-photos', :'b_tenant' || '/' || :'b_campus' || '/b.jpg', null, '{"size": 999, "mimetype": "image/jpeg"}'),
  ('staff-docs', :'a_staff' || '/degree.pdf', null, '{"size": 4096, "mimetype": "application/pdf"}'),
  ('staff-docs', :'b_staff' || '/contract.pdf', null, '{"size": 111, "mimetype": "application/pdf"}');

insert into public.data_export_request (tenant_id, requested_by, status, attempts, started_at) values (:'a_tenant', :'a_owner', 'running', 1, now()) returning id as a_req \gset
insert into public.data_export_request (tenant_id, requested_by, status) values (:'b_tenant', :'b_owner', 'queued') returning id as b_req \gset

-- ── every store is decided ─────────────────────────────────────────────────
select is(
  (select coalesce(string_agg(b.id, ', ' order by b.id), '') from storage.buckets b
    where not exists (select 1 from public.tenant_export_file_source f where f.bucket = b.id)
      and not exists (select 1 from public.tenant_export_bucket_exclusion x where x.bucket = b.id)),
  '', 'HR-16: every storage bucket is exported or left out with a reason (a new bucket: add it to one of the two lists)');
select is(
  (select coalesce(string_agg(x.bucket, ', '), '') from public.tenant_export_bucket_exclusion x
    where exists (select 1 from public.tenant_export_file_source f where f.bucket = x.bucket)),
  '', 'no bucket is on both lists');
select is(
  (select coalesce(string_agg(f.table_key, ', '), '') from public.tenant_export_file_source f
    where not exists (select 1 from public.tenant_export_source s where s.table_key = f.table_key and s.folder = 'data')),
  '', 'files come only from tables whose rows are in the archive');
select is(
  (select coalesce(string_agg(x.bucket, ', ' order by x.bucket), '') from public.tenant_export_bucket_exclusion x),
  'audit-exports, board-exports, import-errors, imports, report_exports, tenant-exports, timetable-exports',
  'what is left out is exports and the files of background jobs, which can be made again');
-- A column that holds a stored path and names no file to export. Each is here for a reason:
--   challan_template.logo_path, staff_certificate_template.letterhead_path: no screen writes
--     them; the logo and letterhead come from branding_asset, whose files are exported.
--   concession_award_document.storage_path, teacher_subject_competency.document_path: no
--     screen uploads these documents; the paths are kept as they were given.
--   data_export_request.storage_path: the export itself.
--   retention_purge_item.storage_path: files already deleted by the retention purge.
select is(
  (select coalesce(string_agg(s.table_key || '.' || a.attname, ', ' order by s.table_key || '.' || a.attname), '')
     from public.tenant_export_source s
     join pg_attribute a on a.attrelid = s.source_table::regclass and a.attnum > 0 and not a.attisdropped and a.atttypid = 'text'::regtype
    where s.folder = 'data' and a.attname ~ '(^|_)path$'
      and not exists (select 1 from public.tenant_export_file_source f where f.table_key = s.table_key and f.path_expr = 't.' || a.attname)),
  'challan_template.logo_path, concession_award_document.storage_path, data_export_request.storage_path, retention_purge_item.storage_path, staff_certificate_template.letterhead_path, teacher_subject_competency.document_path',
  'every stored path in the archive names an exported file, except the six known ones (a new path column: add a file source)');

-- ── the school's files, and only the school's ───────────────────────────────
select public.tenant_export_files(:'a_req', 100) as a_files \gset
select is(
  (select string_agg(e ->> 'key', ' | ' order by e ->> 'key' collate "C") from jsonb_array_elements((:'a_files'::jsonb) -> 'files') e),
  'staff-docs/' || :'a_staff' || '/degree.pdf | student-photos/' || :'a_tenant' || '/' || :'a_campus' || '/ayesha.jpg | student-photos/' || :'a_tenant' || '/' || :'a_campus' || '/lost.jpg',
  'HR-16: the files the school''s records name, each once, in key order');
select is(
  (select count(*)::int from jsonb_array_elements((:'a_files'::jsonb) -> 'files') e where e ->> 'path' like :'b_tenant' || '/%' or e ->> 'path' like :'b_staff' || '/%'),
  0, 'a row of School A that names School B''s file never brings it into A''s archive');
select is(
  (select jsonb_build_object('stored', e -> 'stored', 'bytes', e -> 'bytes', 'mimetype', e -> 'mimetype', 'tables', e -> 'tables')
     from jsonb_array_elements((:'a_files'::jsonb) -> 'files') e where e ->> 'path' like '%/ayesha.jpg'),
  '{"stored": true, "bytes": 2048, "mimetype": "image/jpeg", "tables": ["student"]}'::jsonb,
  'each file says whether the store holds it, its size and type, and which tables name it');
select is(
  (select (e -> 'stored')::text from jsonb_array_elements((:'a_files'::jsonb) -> 'files') e where e ->> 'path' like '%/lost.jpg'),
  'false', 'a file the store has lost is listed as such, for the manifest to say so');
select is(
  (select e ->> 'bucket' from jsonb_array_elements((:'a_files'::jsonb) -> 'files') e where e ->> 'key' like 'staff-docs/%'),
  'staff-docs', 'a staff paper filed under the staff record is the school''s');

select public.tenant_export_files(:'a_req', 1) as p1 \gset
select is(jsonb_array_length((:'p1'::jsonb) -> 'files'), 1, 'pages hold as many files as asked');
select is(
  (select string_agg(e ->> 'key', ' | ' order by e ->> 'key' collate "C") from jsonb_array_elements(public.tenant_export_files(:'a_req', 100, (:'p1'::jsonb) ->> 'last') -> 'files') e),
  'student-photos/' || :'a_tenant' || '/' || :'a_campus' || '/ayesha.jpg | student-photos/' || :'a_tenant' || '/' || :'a_campus' || '/lost.jpg',
  'and the next page starts after the last key of the one before');
select throws_ok(format('select public.tenant_export_files(%L, 10)', :'b_req'), '55000', 'EXPORT_NOT_RUNNING', 'files are listed for a running export only');

-- ── who signs in with what ──────────────────────────────────────────────────
select is(
  (select string_agg(r ->> 'email', ', ' order by r ->> 'email') from jsonb_array_elements(public.tenant_export_rows(:'a_req', 'auth_sign_in', 100) -> 'rows') r),
  'o@xfa.test, p@xfa.test', 'HR-16: the archive says which email each of the school''s people signs in with, and no other school''s');
select ok(not has_table_privilege('authenticated', 'app.export_sign_ins', 'select') and not has_table_privilege('anon', 'app.export_sign_ins', 'select'),
  'nobody signed in reads that list outside an export');

-- ── only the worker lists and records ───────────────────────────────────────
select ok(not has_function_privilege('authenticated', 'public.tenant_export_files(uuid, int, text)', 'execute'), 'a signed-in person cannot list a school''s files');
select ok(not has_function_privilege('authenticated', 'public.record_tenant_export_part(uuid, int, text, text, text, int, bigint, text, jsonb)', 'execute'), 'nor record a part');
select ok(not has_function_privilege('authenticated', 'public.yield_tenant_export(uuid)', 'execute'), 'nor hand an export back to the queue');
select ok(not has_function_privilege('authenticated', 'public.tenant_export_parts_to_purge(int)', 'execute')
       and not has_function_privilege('authenticated', 'public.mark_tenant_export_part_purged(uuid, int)', 'execute'), 'nor delete parts');

-- ── parts ───────────────────────────────────────────────────────────────────
select throws_ok(
  format('select public.record_tenant_export_part(%L, 1, %L, %L, %L, 1, 10, %L, %L)', :'a_req', :'b_tenant' || '/x-files-1.zip', 'a', 'b', repeat('0', 64), '[]'),
  '22023', 'EXPORT_PART_PATH', 'a part is stored in the school''s own folder only');
select public.record_tenant_export_part(:'a_req', 1, :'a_tenant' || '/' || :'a_req' || '-files-1.zip', 'k1', 'k2', 1, 10, repeat('a', 64), '[{"key": "k1", "bytes": 5, "sha256": "x"}]');
select public.record_tenant_export_part(:'a_req', 1, :'a_tenant' || '/' || :'a_req' || '-files-1.zip', 'k1', 'k3', 2, 20, repeat('b', 64), '[]');
select is((select row(count(*)::int, max(file_count), max(last_key)) from public.data_export_file_part where request_id = :'a_req')::text, '(1,2,k3)',
  'making a part again replaces it');

select public.yield_tenant_export(:'a_req');
select is((select row(status, attempts) from public.data_export_request where id = :'a_req')::text, '(queued,0)',
  'HR-16: a run that stops on time hands the export back, and that is not a failed attempt');

update public.data_export_request set status = 'done', completed_at = now(), expires_at = now() + interval '72 hours', storage_path = :'a_tenant' || '/' || :'a_req' || '.zip' where id = :'a_req';

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'a_owner', 'tenant_id', :'a_tenant', 'app_role', 'owner', 'role_id', :'a_owner_role', 'campus_ids', json_build_array(:'a_campus'))::text, true);
select is(public.get_tenant_export_part_download(:'a_req', 1), :'a_tenant' || '/' || :'a_req' || '-files-1.zip', 'the owner downloads a part of a finished export');
select throws_ok(format('select public.get_tenant_export_part_download(%L, 9)', :'a_req'), 'P0002', 'EXPORT_NOT_FOUND', 'a part that does not exist is not found');
select is((select count(*)::int from public.data_export_file_part), 1, 'the owner sees the school''s parts');
select set_config('request.jwt.claims', json_build_object('sub', :'a_principal', 'tenant_id', :'a_tenant', 'app_role', 'principal', 'role_id', :'a_principal_role', 'campus_ids', json_build_array(:'a_campus'))::text, true);
select throws_ok(format('select public.get_tenant_export_part_download(%L, 1)', :'a_req'), '42501', 'PERMISSION_DENIED', 'a principal cannot download the school''s files');
select is((select count(*)::int from public.data_export_file_part), 0, 'nor see its parts');
select set_config('request.jwt.claims', json_build_object('sub', :'b_owner', 'tenant_id', :'b_tenant', 'app_role', 'owner', 'role_id', :'b_owner_role', 'campus_ids', json_build_array(:'b_campus'))::text, true);
select throws_ok(format('select public.get_tenant_export_part_download(%L, 1)', :'a_req'), 'P0002', 'EXPORT_NOT_FOUND', 'another school''s owner finds nothing');
select is((select count(*)::int from public.data_export_file_part), 0, 'and sees no part of it');
reset role;

-- ── parts are deleted with the export ───────────────────────────────────────
select is((select count(*)::int from public.tenant_export_parts_to_purge(1000) p where p.request_id = :'a_req'), 0, 'a live export keeps its parts');
update public.data_export_request set expires_at = now() - interval '1 minute' where id = :'a_req';
select public.expire_tenant_exports();
select is((select count(*)::int from public.tenant_export_parts_to_purge(1000) p where p.request_id = :'a_req'), 1, 'when its link expires, its parts are deleted too');
select public.mark_tenant_export_part_purged(:'a_req', 1);
select ok((select storage_path is null from public.data_export_file_part where request_id = :'a_req' and part = 1), 'and marked as gone');

-- ── loading an archive back ─────────────────────────────────────────────────
select is(app.export_restore_text('''=SUM(A1)') || ' | ' || app.export_restore_text('''-1+HYPERLINK("x")') || ' | ' || app.export_restore_text('''@cmd'),
  '=SUM(A1) | -1+HYPERLINK("x") | @cmd', 'HR-16: the apostrophe that kept a formula from running comes off when the file is loaded');
select is(app.export_restore_text('''-12') || ' | ' || app.export_restore_text('O''Brien') || ' | ' || app.export_restore_text('-12.50'),
  '''-12 | O''Brien | -12.50', 'text that was never guarded is left as it is');
select is(app.export_restore_json('{"city": "Lahore"}') || app.export_restore_json('Lahore'), '{"city": "Lahore"}'::jsonb || '"Lahore"'::jsonb,
  'json is read as json, and a plain string as a json string');
select ok(not has_function_privilege('authenticated', 'app.export_restore_load(text, regclass)', 'execute')
       and not has_function_privilege('service_role', 'app.export_restore_load(text, regclass)', 'execute')
       and not has_function_privilege('service_role', 'app.export_restore_check_clear(uuid)', 'execute'),
  'only the database owner loads an archive; not the app, not the worker');
select throws_ok(format('select app.export_restore_check_clear(%L)', :'a_tenant'), '55000', 'EXPORT_RESTORE_NEEDS_REPLICA_ROLE',
  'the check refuses to take rows out while triggers are on (nothing may cascade or be audited)');

-- A round trip: the rows as the export writes them (each value as text), the school's rows taken
-- out, the file loaded back, and the rows compared.
update public.staff set teaching_days = '{1,2,3}' where id = :'a_staff';
update public.student set address = '{"line1": "House 5, Street 2", "city": "Lahore", "flat": null}', name_ur = '' where tenant_id = :'a_tenant' and gr_number = 'XF-1';
create function pg_temp.stage(p_key text, p_tenant uuid) returns regclass language plpgsql as $$
declare
  v_src public.tenant_export_source%rowtype;
  v_sel text;
begin
  select * into v_src from public.tenant_export_source where table_key = p_key and folder = 'data';
  select string_agg(format('to_jsonb(t) ->> %L as %I', u.c, u.c), ', ' order by u.o) into v_sel from unnest(app.fn_export_columns(v_src)) with ordinality u(c, o);
  execute format('create temp table %I as select %s from %s t where (%s)', 'stage_' || p_key, v_sel, v_src.source_table::regclass,
                 replace(coalesce(v_src.tenant_filter, 't.tenant_id = $1'), '$1', format('%L::uuid', p_tenant)));
  return format('pg_temp.%I', 'stage_' || p_key)::regclass;
end;
$$;
select pg_temp.stage('student', :'a_tenant');
select pg_temp.stage('staff', :'a_tenant');
select app.export_restore_fingerprint('student', :'a_tenant', app.fn_export_columns(s)) as fp_student from public.tenant_export_source s where table_key = 'student' \gset
select app.export_restore_fingerprint('staff', :'a_tenant', app.fn_export_columns(s)) as fp_staff from public.tenant_export_source s where table_key = 'staff' \gset

set local session_replication_role = replica;
select ok(app.export_restore_check_clear(:'a_tenant') > 0, 'with triggers off, the school''s rows are taken out of every exported table');
select is((select count(*)::int from public.student where tenant_id = :'a_tenant') + (select count(*)::int from public.staff where tenant_id = :'a_tenant'), 0, 'students and staff included');
select is(app.export_restore_load('student', 'pg_temp.stage_student'::regclass), 4, 'a file loads every one of its rows');
select is(app.export_restore_load('staff', 'pg_temp.stage_staff'::regclass), 1, 'and so does the next');
select is(app.export_restore_fingerprint('student', :'a_tenant', app.fn_export_columns(s)), :'fp_student', 'HR-16: the students come back exactly: a json address, an empty Urdu name, every date and id')
  from public.tenant_export_source s where table_key = 'student';
select is(app.export_restore_fingerprint('staff', :'a_tenant', app.fn_export_columns(s)), :'fp_staff', 'and the staff exactly, with an array of teaching days')
  from public.tenant_export_source s where table_key = 'staff';

select * from finish();
rollback;
