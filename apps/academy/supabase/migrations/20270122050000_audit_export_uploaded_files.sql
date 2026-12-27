-- ============================================================================
-- The school data export carries the uploaded files, and loads back (audit HR-16).
--
-- What was wrong
--   "Export school data" gave every record, but not one uploaded file: student
--   and staff photographs, admission and staff documents, consent evidence,
--   receipts on expense vouchers, issued certificates, report cards, payslips
--   and the rest. The rows that describe them were there with the stored path,
--   which nobody outside the system can open. A school that left kept its
--   registers and lost its paperwork. And nothing loaded an archive back: the
--   files were "complete enough for a database administrator", untried.
--
-- What this does
--   1. tenant_export_file_source says, for each storage bucket, which column of
--      which exported table names its files. A file is the school's when a row
--      of the school names it and the path is in the school's own folder (or,
--      for the two buckets whose folders are not the school's id, in the folder
--      of the row's own bank account or member of staff). A row that names
--      another school's file never brings it into this school's archive.
--   2. tenant_export_bucket_exclusion lists the buckets that are left out, and
--      why: exports and work files of background jobs, which the school can
--      make again. A test fails when a bucket is on neither list.
--   3. tenant_export_files() lists the school's files in pages, each with the
--      tables that name it and whether storage holds it.
--   4. The files are packed in parts (files-1.zip, files-2.zip, ...) of about
--      200 MB, beside the records archive, so a school with gigabytes of
--      photographs never needs one file that size in memory. Each part is
--      recorded in data_export_file_part as soon as it is stored; the worker
--      runs for a few minutes at a time, and the next run carries on after the
--      last part (yield_tenant_export puts the request back in the queue
--      without counting it as a failed attempt).
--   5. Parts have their own download check, and are deleted with the export:
--      when its link expires, or at once when it fails.
--   6. data/auth_sign_in.csv: the email or phone each person signs in with, so
--      their sign-ins can be made again under the same user id. Passwords and
--      codes never leave.
--   7. app.export_restore_*: what scripts/restore-school-export.mjs needs to load
--      an archive into a database without the school, or to prove, on the
--      database it came from, that it loads back exactly (and roll back).
--      For the database owner only.
-- ============================================================================

set lock_timeout = '5s';

-- ── which rows name a file ──────────────────────────────────────────────────
create table public.tenant_export_file_source (
  id         int generated always as identity primary key,
  bucket     text not null,
  table_key  text not null references public.tenant_export_source (table_key),
  path_expr  text not null,
  path_check text,
  unique (bucket, table_key, path_expr)
);
comment on table public.tenant_export_file_source is
  'Uploaded files in a school data export: the bucket, and the exported table whose rows name its files. Written by migrations only.';
comment on column public.tenant_export_file_source.path_expr is 'The stored path, as an expression on alias t (a row of the table).';
comment on column public.tenant_export_file_source.path_check is
  'When the path says whose file it is, on alias t with $1 as the school. Null: the first folder of the path is the school''s id.';
alter table public.tenant_export_file_source enable row level security;
revoke all on public.tenant_export_file_source from public, anon, authenticated;
grant select on public.tenant_export_file_source to authenticated, service_role;
create policy tenant_export_file_source_read on public.tenant_export_file_source for select to authenticated
  using ((select app.has_permission('tenant.export')));
create policy portal_roles_blocked on public.tenant_export_file_source as restrictive for all to authenticated
  using ((select app.auth_role()) not in ('parent', 'student'))
  with check ((select app.auth_role()) not in ('parent', 'student'));

create table public.tenant_export_bucket_exclusion (
  bucket text primary key,
  reason text not null check (reason in ('own_export', 'queue'))
);
comment on table public.tenant_export_bucket_exclusion is
  'Storage buckets left out of a school data export, and why. Every bucket is here or in tenant_export_file_source. Written by migrations only.';
alter table public.tenant_export_bucket_exclusion enable row level security;
revoke all on public.tenant_export_bucket_exclusion from public, anon, authenticated;
grant select on public.tenant_export_bucket_exclusion to authenticated, service_role;
create policy tenant_export_bucket_exclusion_read on public.tenant_export_bucket_exclusion for select to authenticated
  using ((select app.has_permission('tenant.export')));
create policy portal_roles_blocked on public.tenant_export_bucket_exclusion as restrictive for all to authenticated
  using ((select app.auth_role()) not in ('parent', 'student'))
  with check ((select app.auth_role()) not in ('parent', 'student'));

insert into public.tenant_export_file_source (bucket, table_key, path_expr, path_check) values
  ('admission-docs',        'admission_document',         't.storage_path',     null),
  ('bank-statements',       'bank_statement_import',      't.storage_path',     'split_part(t.storage_path, ''/'', 1) = t.bank_account_id::text'),
  -- a settlement file sits in one shared folder: it is the school's when no other school's import names it
  ('bank-statements',       'gateway_settlement_import',  't.storage_path',
     't.storage_path like ''gateway/%'' and not exists (select 1 from public.gateway_settlement_import o where o.storage_path = t.storage_path and o.tenant_id <> $1)'),
  ('branding',              'branding_asset',             't.storage_path',     null),
  ('census-returns',        'census_return_run',          't.file_path',        null),
  ('certificates',          'certificate_issue',          't.pdf_path',         null),
  ('circulars',             'circular_attachment',        't.storage_path',     null),
  ('consent-evidence',      'consent_record',             't.evidence_path',    null),
  ('datesheets',            'datesheet_version',          't.pdf_path',         null),
  ('downloads',             'download_item',              't.storage_path',     null),
  ('exam-papers',           'exam_paper',                 'app.fn_paper_file_path(t.id, ''paper'')', null),
  ('exam-papers',           'exam_paper',                 'app.fn_paper_file_path(t.id, ''key'')',   null),
  ('expense-attachments',   'expense_voucher',            't.attachment_path',  null),
  ('homework-attachments',  'homework_attachment',        't.storage_path',     null),
  ('homework-submissions',  'homework_submission_file',   't.storage_path',     null),
  ('hostel-visitor-photos', 'hostel_visitor_log',         't.photo_path',       null),
  ('leave-attachments',     'student_leave_attachment',   't.storage_path',     null),
  ('library-covers',        'library_title',              't.cover_path',       null),
  ('payslips',              'payslip',                    't.storage_path',     null),
  ('report-cards',          'report_card',                't.storage_path',     null),
  ('staff-certificates',    'staff_certificate',          't.storage_path',     null),
  -- filed under the member of staff: their sign-in id, or their staff record when they have none
  ('staff-docs',            'staff_document',             't.storage_path',     'split_part(t.storage_path, ''/'', 1) in (t.staff_id::text, t.staff_record_id::text)'),
  ('staff-photos',          'staff',                      't.photo_path',       null),
  ('staff-settlements',     'staff_settlement',           't.pdf_storage_path', null),
  ('student-photos',        'student',                    't.photo_path',       null),
  ('tickets',               'ticket_attachment',          't.file_path',        null),
  ('transcripts',           'transcript_issue',           't.storage_path',     null),
  ('transport-documents',   'transport_vehicle_document', 't.file_path',        null);

insert into public.tenant_export_bucket_exclusion (bucket, reason) values
  ('tenant-exports',    'own_export'),
  ('audit-exports',     'own_export'),
  ('report_exports',    'queue'),
  ('board-exports',     'queue'),
  ('timetable-exports', 'queue'),
  ('imports',           'queue'),
  ('import-errors',     'queue');

-- ── the parts of an export that hold files ──────────────────────────────────
create table public.data_export_file_part (
  request_id      uuid not null references public.data_export_request (id) on delete cascade,
  part            int not null check (part between 1 and 100000),
  tenant_id       uuid not null references public.tenant (id) on delete cascade,
  storage_path    text,
  first_key       text not null,
  last_key        text not null,
  file_count      int not null check (file_count >= 0),
  bytes           bigint not null check (bytes >= 0),
  checksum_sha256 text not null check (checksum_sha256 ~ '^[0-9a-f]{64}$'),
  files           jsonb not null default '[]'::jsonb,
  created_at      timestamptz not null default clock_timestamp(),
  primary key (request_id, part)
);
comment on table public.data_export_file_part is
  'One ZIP of uploaded files belonging to a school data export: the files from first_key to last_key (bucket/path, in byte order). storage_path is null once deleted.';
create index idx_data_export_file_part_tenant on public.data_export_file_part (tenant_id, created_at desc);
alter table public.data_export_file_part enable row level security;
revoke all on public.data_export_file_part from public, anon, authenticated;
grant select on public.data_export_file_part to authenticated;
grant all on public.data_export_file_part to service_role;
create policy data_export_file_part_owner_only on public.data_export_file_part for select to authenticated
  using (tenant_id = (select app.auth_tenant_id()) and (select app.has_permission('tenant.export')));
create policy portal_roles_blocked on public.data_export_file_part as restrictive for all to authenticated
  using ((select app.auth_role()) not in ('parent', 'student'))
  with check ((select app.auth_role()) not in ('parent', 'student'));

insert into public.tenant_export_exclusion (source_table, reason) values
  ('tenant_export_file_source', 'platform'),
  ('tenant_export_bucket_exclusion', 'platform'),
  ('data_export_file_part', 'queue');

-- ── listing a school's files (service_role only) ────────────────────────────
-- One page of the school's files, after p_after (bucket/path, in byte order; null: from the
-- start). Each file once, with the tables whose rows name it, whether storage holds it, and
-- its size. The school comes from the running request, never from the caller.
create or replace function public.tenant_export_files(p_request_id uuid, p_limit int, p_after text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid;
  v_named  text;
  v_out    jsonb;
begin
  select tenant_id into v_tenant from public.data_export_request where id = p_request_id and status = 'running';
  if v_tenant is null then
    raise exception 'EXPORT_NOT_RUNNING' using errcode = '55000';
  end if;
  select string_agg(
           format('select %L::text as bucket, %L::text as table_key, (%s)::text as path from %s t where (%s) and (%s) is not null and (%s)',
                  f.bucket, f.table_key, f.path_expr, s.source_table::regclass, coalesce(s.tenant_filter, 't.tenant_id = $1'), f.path_expr,
                  coalesce(f.path_check, format('split_part((%s)::text, ''/'', 1) = $1::text', f.path_expr))),
           ' union all ' order by f.id)
    into v_named
    from public.tenant_export_file_source f
    join public.tenant_export_source s on s.table_key = f.table_key;
  execute format(
    'with named as (%s),
          files as (select (n.bucket || ''/'' || n.path) collate "C" as key, n.bucket, n.path, array_agg(distinct n.table_key) as tables
                      from named n where n.path <> '''' group by n.bucket, n.path),
          page as (select f.key, f.bucket, f.path, f.tables, o.id is not null as stored, (o.metadata ->> ''size'')::bigint as bytes,
                          o.metadata ->> ''mimetype'' as mimetype
                     from files f left join storage.objects o on o.bucket_id = f.bucket and o.name = f.path
                    where $2::text is null or f.key > $2::text collate "C"
                    order by f.key limit $3)
     select jsonb_build_object(
              ''files'', coalesce(jsonb_agg(jsonb_build_object(''key'', p.key, ''bucket'', p.bucket, ''path'', p.path, ''tables'', to_jsonb(p.tables),
                                                              ''stored'', p.stored, ''bytes'', p.bytes, ''mimetype'', p.mimetype) order by p.key), ''[]''::jsonb),
              ''last'', max(p.key))
       from page p', v_named)
    into v_out using v_tenant, p_after, least(greatest(p_limit, 1), 5000);
  return v_out;
end;
$$;
revoke execute on function public.tenant_export_files(uuid, int, text) from public, anon, authenticated;
grant execute on function public.tenant_export_files(uuid, int, text) to service_role;

-- A part is recorded as soon as its ZIP is stored. Building the same part again (a run that
-- stopped before recording it) replaces the row.
create or replace function public.record_tenant_export_part(
  p_request_id uuid, p_part int, p_storage_path text, p_first_key text, p_last_key text,
  p_file_count int, p_bytes bigint, p_checksum text, p_files jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid;
begin
  select tenant_id into v_tenant from public.data_export_request where id = p_request_id and status = 'running';
  if v_tenant is null then
    raise exception 'EXPORT_NOT_RUNNING' using errcode = '55000';
  end if;
  if p_storage_path is null or split_part(p_storage_path, '/', 1) <> v_tenant::text then
    raise exception 'EXPORT_PART_PATH' using errcode = '22023';
  end if;
  insert into public.data_export_file_part (request_id, part, tenant_id, storage_path, first_key, last_key, file_count, bytes, checksum_sha256, files)
  values (p_request_id, p_part, v_tenant, p_storage_path, p_first_key, p_last_key, p_file_count, p_bytes, p_checksum, coalesce(p_files, '[]'::jsonb))
  on conflict (request_id, part) do update
    set storage_path = excluded.storage_path, first_key = excluded.first_key, last_key = excluded.last_key, file_count = excluded.file_count,
        bytes = excluded.bytes, checksum_sha256 = excluded.checksum_sha256, files = excluded.files, created_at = clock_timestamp();
end;
$$;
revoke execute on function public.record_tenant_export_part(uuid, int, text, text, text, int, bigint, text, jsonb) from public, anon, authenticated;
grant execute on function public.record_tenant_export_part(uuid, int, text, text, text, int, bigint, text, jsonb) to service_role;

-- The worker stops after a few minutes and hands the request back: the next run carries on
-- after the last part. Stopping on purpose is not a failed attempt.
create or replace function public.yield_tenant_export(p_request_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.data_export_request
     set status = 'queued', attempts = greatest(attempts - 1, 0)
   where id = p_request_id and status = 'running';
$$;
revoke execute on function public.yield_tenant_export(uuid) from public, anon, authenticated;
grant execute on function public.yield_tenant_export(uuid) to service_role;

-- ── downloading a part ──────────────────────────────────────────────────────
-- The same checks as the records archive: the right permission, the caller's own school, the
-- export finished and its 72 hours not over.
create or replace function public.get_tenant_export_part_download(p_id uuid, p_part int)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req  public.data_export_request%rowtype;
  v_path text;
begin
  if app.auth_tenant_id() is null then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;
  if not app.has_permission('tenant.export') then
    raise exception 'PERMISSION_DENIED' using errcode = '42501';
  end if;
  select * into v_req from public.data_export_request where id = p_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'EXPORT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_req.status = 'expired' or (v_req.status = 'done' and v_req.expires_at <= now()) then
    raise exception 'EXPORT_LINK_EXPIRED' using errcode = 'P0001', hint = 'Request a new export';
  end if;
  if v_req.status <> 'done' then
    raise exception 'EXPORT_NOT_READY' using errcode = '55000';
  end if;
  select storage_path into v_path from public.data_export_file_part where request_id = p_id and part = p_part;
  if v_path is null then
    raise exception 'EXPORT_NOT_FOUND' using errcode = 'P0002';
  end if;
  return v_path;
end;
$$;
revoke execute on function public.get_tenant_export_part_download(uuid, int) from public, anon;
grant execute on function public.get_tenant_export_part_download(uuid, int) to authenticated;

-- ── deleting parts ──────────────────────────────────────────────────────────
-- With the export when its link expires, and at once when the export failed for good.
create or replace function public.tenant_export_parts_to_purge(p_limit int default 200)
returns table (request_id uuid, part int, storage_path text)
language sql
security definer
set search_path = ''
as $$
  select p.request_id, p.part, p.storage_path
    from public.data_export_file_part p
    join public.data_export_request r on r.id = p.request_id
   where p.storage_path is not null and r.status in ('expired', 'failed')
   order by p.created_at
   limit least(greatest(p_limit, 1), 1000);
$$;
revoke execute on function public.tenant_export_parts_to_purge(int) from public, anon, authenticated;
grant execute on function public.tenant_export_parts_to_purge(int) to service_role;

create or replace function public.mark_tenant_export_part_purged(p_request_id uuid, p_part int)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.data_export_file_part p set storage_path = null
   where p.request_id = p_request_id and p.part = p_part
     and exists (select 1 from public.data_export_request r where r.id = p.request_id and r.status in ('expired', 'failed'));
$$;
revoke execute on function public.mark_tenant_export_part_purged(uuid, int) from public, anon, authenticated;
grant execute on function public.mark_tenant_export_part_purged(uuid, int) to service_role;

-- ── who signs in with what ──────────────────────────────────────────────────
-- Sign-ins live outside the school's tables, so a loaded archive had people with no way to sign
-- in. The email or phone each person signs in with goes in data/auth_sign_in.csv, so their
-- sign-ins can be made again under the same user id. Passwords and codes never leave.
create view app.export_sign_ins as
select u.tenant_id, u.user_id, a.email::text as email, a.phone::text as phone
  from public.app_user u
  join auth.users a on a.id = u.user_id;
revoke all on app.export_sign_ins from public, anon, authenticated;
insert into public.tenant_export_source (table_key, file_name, source_table, order_by, folder, title, tenant_filter, key_column, omit_columns) values
  ('auth_sign_in', 'data/auth_sign_in.csv', 'app.export_sign_ins', 'user_id', 'data', null, null, 'user_id', '{}');

-- ── loading an archive back ─────────────────────────────────────────────────
-- scripts/restore-school-export.mjs turns an archive into a psql script that uses these. They are
-- for a database administrator (the postgres role); nobody signed in to the app can run them.
-- Every value in data/ is the stored value written as text; these turn it back.

-- A text cell the export guarded against running as a spreadsheet formula has a leading
-- apostrophe (lib/tenant-export/archive.ts, csvCell): it comes off again here.
create or replace function app.export_restore_text(v text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
           when v ~ '^''[=@\t\r]' or (v ~ '^''[+-]' and substr(v, 2) !~ '^[+-]?[0-9]+(\.[0-9]+)?$') then substr(v, 2)
           else v
         end;
$$;

-- A json value is written as json, except a plain string, which is written as the string.
create or replace function app.export_restore_json(v text)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
begin
  return v::jsonb;
exception when others then
  return to_jsonb(app.export_restore_text(v));
end;
$$;

-- The expression that turns staging column s.<col> back into a value of the column's type.
create or replace function app.export_restore_expr(p_col text, p_type oid, p_typmod int)
returns text
language sql
stable
set search_path = ''
as $$
  select case
           -- an array was written as a json array
           when t.typcategory = 'A' then
             format('case when s.%1$I is null then null when left(s.%1$I, 1) = ''['' then array(select jsonb_array_elements_text(s.%1$I::jsonb))::%2$s else s.%1$I::%2$s end',
                    p_col, pg_catalog.format_type(p_type, p_typmod))
           when p_type in ('jsonb'::regtype, 'json'::regtype) then format('app.export_restore_json(s.%I)::%s', p_col, pg_catalog.format_type(p_type, p_typmod))
           when t.typcategory = 'S' then format('app.export_restore_text(s.%I)::%s', p_col, pg_catalog.format_type(p_type, p_typmod))
           else format('s.%I::%s', p_col, pg_catalog.format_type(p_type, p_typmod))
         end
    from pg_catalog.pg_type t
   where t.oid = p_type;
$$;

-- Loads one data/ file from a staging table (its columns named as in the file, all text) into its
-- table. A column that never leaves the database and may not be empty (a device's key) gets a
-- value nobody knows, so it has to be set again. Returns the rows loaded.
create or replace function app.export_restore_load(p_table_key text, p_staging regclass)
returns int
language plpgsql
set search_path = ''
as $$
declare
  v_table regclass;
  v_cols  text;
  v_vals  text;
  v_n     int;
begin
  select source_table::regclass into v_table from public.tenant_export_source where table_key = p_table_key and folder = 'data';
  if v_table is null then
    raise exception 'EXPORT_TABLE_UNKNOWN: %', p_table_key using errcode = '22023';
  end if;
  select string_agg(format('%I', a.attname), ', ' order by a.attnum),
         string_agg(app.export_restore_expr(a.attname, a.atttypid, a.atttypmod), ', ' order by a.attnum)
    into v_cols, v_vals
    from pg_catalog.pg_attribute a
   where a.attrelid = v_table and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
     and exists (select 1 from pg_catalog.pg_attribute s where s.attrelid = p_staging and s.attname = a.attname and s.attnum > 0 and not s.attisdropped);
  select v_cols || coalesce(string_agg(format(', %I', a.attname), '' order by a.attnum), ''),
         v_vals || coalesce(string_agg(format(', (%L || gen_random_uuid())::%s', 'restored:', pg_catalog.format_type(a.atttypid, a.atttypmod)), '' order by a.attnum), '')
    into v_cols, v_vals
    from pg_catalog.pg_attribute a
    left join pg_catalog.pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
   where a.attrelid = v_table and a.attnum > 0 and not a.attisdropped and a.attgenerated = '' and a.attidentity = '' and a.attnotnull and d.adbin is null
     and not exists (select 1 from pg_catalog.pg_attribute s where s.attrelid = p_staging and s.attname = a.attname and s.attnum > 0 and not s.attisdropped);
  execute format('insert into %s (%s) overriding system value select %s from %s s', v_table, v_cols, v_vals, p_staging);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- The rows of one exported table that belong to the school, as one fingerprint: their count and
-- an md5 of every row (the exported columns only), in a fixed order. p_request leaves out the
-- export's own rows (its request, which was running when it was made, and the audit line written
-- when it finished): an archive cannot hold its own ending.
create or replace function app.export_restore_fingerprint(p_table_key text, p_tenant uuid, p_cols text[], p_request uuid default null)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_src  public.tenant_export_source%rowtype;
  v_list text;
  v_own  text := '';
  v_out  text;
begin
  select * into v_src from public.tenant_export_source where table_key = p_table_key and folder = 'data';
  if not found then
    raise exception 'EXPORT_TABLE_UNKNOWN: %', p_table_key using errcode = '22023';
  end if;
  select string_agg(format('t.%I', u.c), ', ' order by u.o) into v_list from unnest(p_cols) with ordinality u(c, o);
  if p_request is not null and p_table_key = 'data_export_request' then
    v_own := format(' and t.id <> %L::uuid', p_request);
  elsif p_request is not null and p_table_key = 'tenant_export_audit' then
    v_own := format(' and t.request_id <> %L::uuid', p_request);
  end if;
  execute format('select count(*) || '':'' || md5(coalesce(string_agg(q.x::text, E''\n'' order by q.x::text), '''')) '
                 'from (select to_jsonb(r) as x from (select %s from %s t where (%s)%s) r) q',
                 v_list, v_src.source_table::regclass, coalesce(v_src.tenant_filter, 't.tenant_id = $1'), v_own)
    into v_out using p_tenant;
  return v_out;
end;
$$;

-- For the check only: takes every row of the school out of every exported table, the rows
-- worked out before any is removed. It refuses to run unless triggers are off for the session
-- (session_replication_role = replica), so nothing cascades and nothing is written to the
-- audit trail; the check script rolls the whole transaction back.
create or replace function app.export_restore_check_clear(p_tenant uuid)
returns int
language plpgsql
set search_path = ''
as $$
declare
  v_src record;
  v_n   int := 0;
  v_k   int;
begin
  if current_setting('session_replication_role') <> 'replica' then
    raise exception 'EXPORT_RESTORE_NEEDS_REPLICA_ROLE' using errcode = '55000';
  end if;
  create temp table if not exists export_restore_doomed (tbl regclass, row_ctid tid) on commit drop;
  -- tables only: the sign-in list is a view over the sign-ins, which the check leaves alone
  for v_src in select s.source_table, s.tenant_filter
                 from public.tenant_export_source s
                 join pg_catalog.pg_class c on c.oid = s.source_table::regclass and c.relkind in ('r', 'p')
                where s.folder = 'data' loop
    execute format('insert into pg_temp.export_restore_doomed select %L::regclass, t.ctid from %s t where (%s)',
                   v_src.source_table, v_src.source_table::regclass, coalesce(v_src.tenant_filter, 't.tenant_id = $1'))
      using p_tenant;
  end loop;
  for v_src in select distinct d.tbl from pg_temp.export_restore_doomed d loop
    execute format('delete from %s t where t.ctid in (select d.row_ctid from pg_temp.export_restore_doomed d where d.tbl = %L::regclass)', v_src.tbl, v_src.tbl);
    get diagnostics v_k = row_count;
    v_n := v_n + v_k;
  end loop;
  return v_n;
end;
$$;

revoke execute on function app.export_restore_text(text) from public, anon, authenticated, service_role;
revoke execute on function app.export_restore_json(text) from public, anon, authenticated, service_role;
revoke execute on function app.export_restore_expr(text, oid, int) from public, anon, authenticated, service_role;
revoke execute on function app.export_restore_load(text, regclass) from public, anon, authenticated, service_role;
revoke execute on function app.export_restore_fingerprint(text, uuid, text[], uuid) from public, anon, authenticated, service_role;
revoke execute on function app.export_restore_check_clear(uuid) from public, anon, authenticated, service_role;
