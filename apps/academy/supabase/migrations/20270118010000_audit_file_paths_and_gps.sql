-- Audit step 3.34 (AUTH-11, AUTH-12, API-16): stored file paths are checked, the permission to
-- file a staff document is checked before the file is written, and one bad vehicle id no longer
-- throws away a whole batch of GPS positions.
--
-- AUTH-11. attach_census_file() stored whatever path it was given. The download route then read
-- that path with the service role, which no storage rule limits. A principal could point their
-- own census return at another school's file and download it. The path must now be the one the
-- app writes: <school id>/<campus id>/<name>-<run id>.csv or .xlsx.
--
-- The same gap was in add_staff_document() and add_staff_compliance_document(): any member of
-- staff may file a document against themselves, and the path was not checked, so they could
-- register the path of someone else's scan and open it through the preview link. A path must
-- now sit in the folder of the member of staff the document is filed against.
--
-- AUTH-12. The two staff document screens wrote the uploaded file first and asked the database
-- whether the person was allowed afterwards. staff_document_folder() answers that question
-- before anything is written.
--
-- API-16. ingest_vehicle_pings() cast the vehicle id outside the block that catches a bad ping,
-- so one malformed id failed the whole batch, and a tracker that retries would send the same
-- batch for ever. A bad id is now one rejected ping.

-- ── helpers ──────────────────────────────────────────────────────────────────

create function app.fn_census_path_ok(p_path text, p_tenant uuid, p_campus uuid, p_run uuid)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_path is not null
     and position('..' in p_path) = 0
     and p_path ~ ('^' || p_tenant::text || '/' || p_campus::text || '/[A-Za-z0-9_.-]{1,120}-' || p_run::text || '\.(csv|xlsx)$');
$$;

revoke execute on function app.fn_census_path_ok(text, uuid, uuid, uuid) from public, anon;
grant execute on function app.fn_census_path_ok(text, uuid, uuid, uuid) to authenticated, service_role;

comment on function app.fn_census_path_ok(text, uuid, uuid, uuid) is
  'True when a census file path is the one the app writes for this run: school/campus/name-run.csv or .xlsx.';

-- A staff document sits in the folder named after the id the document is filed against
-- (the staff record id or the login id), one level deep.
create function app.fn_staff_doc_path_ok(p_path text, p_given uuid, p_record uuid, p_user uuid)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_path is null
      or (position('..' in p_path) = 0
          and p_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9_.-]{1,120}$'
          and split_part(p_path, '/', 1) in (p_given::text, coalesce(p_record::text, ''), coalesce(p_user::text, '')));
$$;

revoke execute on function app.fn_staff_doc_path_ok(text, uuid, uuid, uuid) from public, anon;
grant execute on function app.fn_staff_doc_path_ok(text, uuid, uuid, uuid) to authenticated, service_role;

comment on function app.fn_staff_doc_path_ok(text, uuid, uuid, uuid) is
  'True when a staff document path is empty or sits in the folder of the member of staff it is filed against.';

-- ── AUTH-11: census return file ──────────────────────────────────────────────

create or replace function public.attach_census_file(p_run_id uuid, p_file_path text, p_sha256 text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.census_return_run%rowtype;
begin
  if app.auth_role() not in ('owner', 'super_admin', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_run
    from public.census_return_run
   where id = p_run_id and tenant_id = app.auth_tenant_id() and status = 'done'
     and (app.auth_role() in ('owner', 'super_admin') or campus_id = any (app.auth_campus_ids()))
     for update;
  if not found then
    raise exception 'CENSUS_RUN_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not app.fn_census_path_ok(p_file_path, v_run.tenant_id, v_run.campus_id, v_run.id) then
    raise exception 'FILE_PATH_INVALID' using errcode = '22023';
  end if;
  update public.census_return_run set file_path = p_file_path, file_sha256 = p_sha256 where id = v_run.id;
end;
$$;

revoke execute on function public.attach_census_file(uuid, text, text) from public, anon;
grant execute on function public.attach_census_file(uuid, text, text) to authenticated, service_role;

-- ── AUTH-12: may this person file a document for that member of staff? ───────

create function public.staff_document_folder(p_staff_id uuid, p_compliance boolean default false)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_ref record;
begin
  if (select auth.uid()) is null or app.auth_tenant_id() is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_compliance and app.auth_role() not in ('super_admin', 'owner', 'hr_manager') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_ref from app.fn_staff_ref(p_staff_id, app.auth_tenant_id());
  if v_ref.record_id is null and v_ref.user_id is null then
    raise exception 'STAFF_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not p_compliance
     and app.auth_role() not in ('super_admin', 'owner', 'principal', 'hr_manager')
     and v_ref.user_id is distinct from (select auth.uid()) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return p_staff_id::text;
end;
$$;

revoke execute on function public.staff_document_folder(uuid, boolean) from public, anon;
grant execute on function public.staff_document_folder(uuid, boolean) to authenticated, service_role;

comment on function public.staff_document_folder(uuid, boolean) is
  'Asked before a staff document is uploaded: the folder the scan goes in, or FORBIDDEN / STAFF_NOT_FOUND. The same rule the two functions that record the document apply.';

create or replace function public.add_staff_document(p_staff_id uuid, p_label text, p_storage_path text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id uuid := app.auth_tenant_id();
  v_ref       record;
  v_id        uuid;
begin
  select * into v_ref from app.fn_staff_ref(p_staff_id, v_tenant_id);
  if v_ref.record_id is null and v_ref.user_id is null then
    raise exception 'STAFF_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'hr_manager') and v_ref.user_id is distinct from auth.uid() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not app.fn_staff_doc_path_ok(p_storage_path, p_staff_id, v_ref.record_id, v_ref.user_id) then
    raise exception 'FILE_PATH_INVALID' using errcode = '22023';
  end if;

  insert into public.staff_document (tenant_id, staff_id, staff_record_id, label, storage_path, uploaded_by)
  values (v_tenant_id, v_ref.user_id, v_ref.record_id, p_label, p_storage_path, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.add_staff_document(uuid, text, text) from public, anon;
grant execute on function public.add_staff_document(uuid, text, text) to authenticated, service_role;

create or replace function public.add_staff_compliance_document(
  p_staff_id uuid, p_document_type text, p_expires_on date, p_label text default null, p_storage_path text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.auth_tenant_id();
  v_ref    record;
  v_label  text;
  v_id     uuid;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'hr_manager') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_ref from app.fn_staff_ref(p_staff_id, v_tenant);
  if v_ref.record_id is null and v_ref.user_id is null then
    raise exception 'STAFF_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not app.fn_staff_doc_path_ok(p_storage_path, p_staff_id, v_ref.record_id, v_ref.user_id) then
    raise exception 'FILE_PATH_INVALID' using errcode = '22023';
  end if;
  select coalesce(nullif(btrim(p_label), ''), p.label) into v_label
    from public.document_type_policy p where p.tenant_id = v_tenant and p.document_type = p_document_type;
  if v_label is null then
    raise exception 'DOCUMENT_TYPE_UNKNOWN' using errcode = '22023';
  end if;
  insert into public.staff_document (tenant_id, staff_id, staff_record_id, label, storage_path, uploaded_by, document_type, expires_on)
  values (v_tenant, v_ref.user_id, v_ref.record_id, v_label, p_storage_path, (select auth.uid()), p_document_type, p_expires_on)
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.add_staff_compliance_document(uuid, text, date, text, text) from public, anon;
grant execute on function public.add_staff_compliance_document(uuid, text, date, text, text) to authenticated, service_role;

-- ── API-16: one bad ping is one rejected ping ────────────────────────────────

create or replace function public.ingest_vehicle_pings(p_tenant_id uuid, p_pings jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  ev        jsonb;
  v_veh     public.transport_vehicle%rowtype;
  v_veh_id  uuid;
  v_reg     text;
  v_ts      timestamptz;
  v_lat     numeric;
  v_lng     numeric;
  v_speed   numeric;
  v_head    numeric;
  v_acc int := 0; v_dup int := 0; v_rej int := 0;
  v_rows int;
begin
  if not app.fn_tenant_is_served(p_tenant_id) then
    raise exception 'TENANT_NOT_ACTIVE' using errcode = '55000';
  end if;
  if not app.feature_enabled_for(p_tenant_id, 'transport_gps') then
    raise exception 'FEATURE_OFF' using errcode = '42501';
  end if;
  if jsonb_typeof(p_pings) <> 'array' then
    raise exception 'PINGS_INVALID' using errcode = '22023';
  end if;
  if jsonb_array_length(p_pings) > 100 then
    raise exception 'BATCH_TOO_LARGE' using errcode = '22023';
  end if;
  for ev in select * from jsonb_array_elements(p_pings) loop
    begin
      v_ts := (ev ->> 'device_ts')::timestamptz;
      v_lat := (ev ->> 'lat')::numeric;
      v_lng := (ev ->> 'lng')::numeric;
      v_speed := nullif(ev ->> 'speed_kmh', '')::numeric;
      v_head := nullif(ev ->> 'heading', '')::numeric;
      -- Inside the guarded block: an id that is not a uuid is this ping's fault, not the batch's.
      v_veh_id := nullif(btrim(ev ->> 'vehicle_id'), '')::uuid;
      v_reg := upper(btrim(ev ->> 'reg_no'));
      if v_ts is null or v_lat is null or v_lng is null
         or v_lat not between -90 and 90 or v_lng not between -180 and 180 or v_ts > now() + interval '5 minutes' or v_ts < now() - interval '3 days'
         or coalesce(v_speed, 0) not between 0 and 300 or coalesce(v_head, 0) not between 0 and 360 then
        v_rej := v_rej + 1;
        continue;
      end if;
    exception when others then
      v_rej := v_rej + 1;
      continue;
    end;
    select * into v_veh from public.transport_vehicle
     where tenant_id = p_tenant_id
       and (v_veh_id is not null and id = v_veh_id or v_veh_id is null and reg_no = v_reg);
    if not found then
      v_rej := v_rej + 1;
      continue;
    end if;
    perform app.fn_ensure_ping_partition((v_ts at time zone 'UTC')::date);
    insert into public.transport_vehicle_ping (tenant_id, vehicle_id, lat, lng, speed_kmh, heading, pinged_at)
    values (p_tenant_id, v_veh.id, v_lat, v_lng, v_speed, v_head::smallint, v_ts)
    on conflict (vehicle_id, pinged_at) do nothing;
    get diagnostics v_rows = row_count;
    if v_rows = 0 then
      v_dup := v_dup + 1;
      continue;
    end if;
    v_acc := v_acc + 1;
    insert into public.transport_vehicle_position_latest (vehicle_id, tenant_id, campus_id, lat, lng, speed_kmh, heading, pinged_at, updated_at)
    values (v_veh.id, p_tenant_id, v_veh.campus_id, v_lat, v_lng, v_speed, v_head::smallint, v_ts, now())
    on conflict (vehicle_id) do update
      set lat = excluded.lat, lng = excluded.lng, speed_kmh = excluded.speed_kmh, heading = excluded.heading, pinged_at = excluded.pinged_at, updated_at = now()
      where public.transport_vehicle_position_latest.pinged_at < excluded.pinged_at;
  end loop;
  return jsonb_build_object('accepted', v_acc, 'duplicates', v_dup, 'rejected', v_rej);
end;
$$;

revoke execute on function public.ingest_vehicle_pings(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.ingest_vehicle_pings(uuid, jsonb) to service_role;
