-- Branding is the school owner's: the logo, the campus addresses printed under it, the signature and stamp,
-- the colours and the school name. The signature, stamp, colours and name already were; a principal could
-- still replace the logo and edit addresses. These four functions are as before, minus 'principal'.

CREATE OR REPLACE FUNCTION public.create_branding_asset(p_asset_type branding_asset_type, p_width_px integer, p_height_px integer, p_bytes integer, p_mime_type text, p_file_ext text, p_campus_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id  uuid := app.auth_tenant_id();
  v_min_width  int;
  v_version    int;
  v_id         uuid := gen_random_uuid();
  v_path       text;
  v_scope      text;
begin
  if app.auth_role() not in ('super_admin', 'owner') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  -- FR-T09 AC4: a signature or a stamp is the school's mark of authenticity,
  -- not branding.
  if p_asset_type in ('signature', 'stamp') and app.auth_role() not in ('super_admin', 'owner') then
    raise exception 'FORBIDDEN'
      using errcode = '42501',
            detail = format('asset_type=%s role=%s', p_asset_type, app.auth_role()),
            hint = 'Only an Owner or Super Admin may upload a signature or a school stamp.';
  end if;
  if p_campus_id is not null and not exists (select 1 from public.campus where id = p_campus_id and tenant_id = v_tenant_id) then
    raise exception 'CAMPUS_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_mime_type not in ('image/jpeg', 'image/png') then
    raise exception 'UNSUPPORTED_FILE_TYPE' using errcode = '22023';
  end if;
  if p_bytes > 3145728 then
    raise exception 'ASSET_TOO_LARGE' using errcode = '23514', detail = 'max_bytes=3145728';
  end if;

  v_min_width := case p_asset_type when 'logo' then 600 when 'letterhead' then 1000 else 200 end;
  if p_width_px < v_min_width then
    raise exception 'ASSET_RESOLUTION_TOO_LOW' using errcode = '23514', detail = format('min_width_px=%s', v_min_width);
  end if;

  select coalesce(max(version), 0) + 1 into v_version
    from public.branding_asset
   where tenant_id = v_tenant_id and campus_id is not distinct from p_campus_id and asset_type = p_asset_type;

  v_scope := coalesce(p_campus_id::text, 'tenant');
  v_path := v_tenant_id::text || '/' || v_scope || '/' || p_asset_type::text || '/' || v_version::text || '.' || p_file_ext;

  insert into public.branding_asset (id, tenant_id, campus_id, asset_type, storage_path, width_px, height_px, bytes, version, uploaded_by)
  values (v_id, v_tenant_id, p_campus_id, p_asset_type, v_path, p_width_px, p_height_px, p_bytes, v_version, auth.uid());

  return jsonb_build_object('asset_id', v_id, 'storage_path', v_path);
end;
$function$

;

CREATE OR REPLACE FUNCTION public.confirm_branding_asset(p_asset_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_asset public.branding_asset%rowtype;
begin
  if app.auth_role() not in ('super_admin', 'owner') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_asset from public.branding_asset where id = p_asset_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'ASSET_NOT_FOUND' using errcode = 'P0002';
  end if;

  update public.branding_asset
     set is_current = false
   where tenant_id = v_asset.tenant_id and campus_id is not distinct from v_asset.campus_id
     and asset_type = v_asset.asset_type and is_current;

  update public.branding_asset set is_current = true where id = p_asset_id;
end;
$function$

;

CREATE OR REPLACE FUNCTION public.delete_branding_asset(p_asset_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if app.auth_role() not in ('super_admin', 'owner') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  delete from public.branding_asset where id = p_asset_id and tenant_id = app.auth_tenant_id() and not is_current;
  if not found then
    raise exception 'ASSET_NOT_DELETABLE' using errcode = '55000';
  end if;
end;
$function$

;

CREATE OR REPLACE FUNCTION public.set_campus_address(p_campus_id uuid, p_address_en text, p_address_ur text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if app.auth_role() not in ('owner', 'super_admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not exists (select 1 from public.campus c where c.id = p_campus_id and c.tenant_id = app.auth_tenant_id()
                 and (app.auth_role() in ('owner', 'super_admin') or c.id = any (app.auth_campus_ids()))) then
    raise exception 'CAMPUS_NOT_FOUND' using errcode = 'P0002';
  end if;
  insert into public.campus_branding (campus_id, tenant_id, address_en, address_ur, updated_by, updated_at)
  values (p_campus_id, app.auth_tenant_id(), nullif(btrim(p_address_en), ''), nullif(btrim(p_address_ur), ''), (select auth.uid()), clock_timestamp())
  on conflict (campus_id) do update set address_en = excluded.address_en, address_ur = excluded.address_ur, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
end;
$function$

;
