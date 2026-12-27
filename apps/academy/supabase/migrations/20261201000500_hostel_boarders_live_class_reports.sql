-- Smoke-test fixes (2026-12-01):
-- mess-off and visitor entries need a student who lives in the hostel; live classes can't start in the past
-- or be scheduled twice; saved report names are unique per owner.

CREATE OR REPLACE FUNCTION public.record_mess_off(p_student_id uuid, p_from date, p_to date, p_reason text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_stud public.student%rowtype;
begin
  select * into v_stud from public.student where id = p_student_id and tenant_id = app.auth_tenant_id() and deleted_at is null;
  if not found then
    raise exception 'STUDENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform app.fn_hostel_assert_staff(v_stud.campus_id);
  if not exists (select 1 from public.hostel_allocation a where a.student_id = p_student_id and (a.ends_on is null or a.ends_on >= p_from) and a.starts_on <= p_to) then
    raise exception 'NOT_A_BOARDER' using errcode = '22023';
  end if;
  return app.fn_mess_off_insert(v_stud, p_from, p_to, p_reason, 'approved');
end;
$function$;

CREATE OR REPLACE FUNCTION public.log_hostel_visit(p_student_id uuid, p_visitor_name text, p_visitor_cnic text, p_relationship text DEFAULT NULL::text, p_phone text DEFAULT NULL::text, p_photo_path text DEFAULT NULL::text, p_visit_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_stud   public.student%rowtype;
  v_digits text := regexp_replace(coalesce(p_visitor_cnic, ''), '\D', '', 'g');
  v_cnic   text;
  v_rel    text;
  v_verified boolean := false;
  v_id     uuid := coalesce(p_visit_id, gen_random_uuid());
begin
  select * into v_stud from public.student where id = p_student_id and tenant_id = app.auth_tenant_id() and deleted_at is null;
  if not found then
    raise exception 'STUDENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not app.fn_visitor_staff(v_stud.tenant_id, v_stud.campus_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not exists (select 1 from public.hostel_allocation a where a.student_id = p_student_id
                  and a.starts_on <= app.fn_karachi_today() and (a.ends_on is null or a.ends_on >= app.fn_karachi_today())) then
    raise exception 'NOT_A_BOARDER' using errcode = '22023';
  end if;
  if length(v_digits) <> 13 then
    raise exception 'CNIC_INVALID' using errcode = '22023';
  end if;
  v_cnic := substr(v_digits, 1, 5) || '-' || substr(v_digits, 6, 7) || '-' || substr(v_digits, 13, 1);
  if p_photo_path is not null and p_photo_path not like v_stud.tenant_id::text || '/' || v_stud.campus_id::text || '/' || v_id::text || '%' then
    raise exception 'PHOTO_PATH_INVALID' using errcode = '22023';
  end if;
  select sg.relationship::text into v_rel
    from public.student_guardian sg join public.guardian g on g.id = sg.guardian_id
   where sg.student_id = p_student_id and sg.to_date is null and g.cnic_digits = v_digits
   limit 1;
  if found then
    v_verified := true;
  else
    v_rel := nullif(btrim(p_relationship), '');
  end if;
  insert into public.hostel_visitor_log (id, tenant_id, campus_id, student_id, visitor_name, visitor_cnic, relationship, phone, verified, photo_path, recorded_by)
  values (v_id, v_stud.tenant_id, v_stud.campus_id, p_student_id, btrim(p_visitor_name), v_cnic, v_rel, nullif(btrim(p_phone), ''), v_verified, p_photo_path, (select auth.uid()));
  return jsonb_build_object('id', v_id, 'verified', v_verified, 'relationship', v_rel);
end;
$function$;

CREATE OR REPLACE FUNCTION public.schedule_live_class(p_section_id uuid, p_title text, p_starts_at timestamp with time zone, p_duration_min smallint, p_meeting_url text, p_subject_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_campus uuid;
  v_id     uuid;
begin
  if app.auth_tenant_id() is null or app.auth_role() in ('parent', 'student', 'none') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select campus_id into v_campus from public.class_section where id = p_section_id and tenant_id = app.auth_tenant_id();
  if v_campus is null then
    raise exception 'SECTION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (v_campus = any (app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_starts_at < now() - interval '5 minutes' then
    raise exception 'START_IN_PAST' using errcode = '22023';
  end if;
  if exists (select 1 from public.live_class where section_id = p_section_id and subject_id is not distinct from p_subject_id
              and starts_at = p_starts_at and lower(btrim(title)) = lower(btrim(p_title))) then
    raise exception 'LIVE_CLASS_DUPLICATE' using errcode = '23505';
  end if;
  insert into public.live_class (tenant_id, campus_id, section_id, subject_id, title, starts_at, duration_min, meeting_url)
  values (app.auth_tenant_id(), v_campus, p_section_id, p_subject_id, btrim(p_title), p_starts_at, p_duration_min, btrim(p_meeting_url))
  returning id into v_id;
  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_report(p_name text, p_dataset_key text, p_definition jsonb, p_is_shared boolean DEFAULT false, p_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := (select auth.uid());
  v_id  uuid;
begin
  if v_uid is null or app.auth_tenant_id() is null then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;
  perform app.fn_report_plan(p_dataset_key, p_definition);   -- raises column_not_permitted / DEFINITION_INVALID
  if exists (select 1 from public.saved_report where owner_user_id = v_uid and tenant_id = app.auth_tenant_id()
              and lower(btrim(name)) = lower(btrim(p_name)) and id is distinct from p_id) then
    raise exception 'REPORT_NAME_DUPLICATE' using errcode = '23505';
  end if;
  if p_id is null then
    insert into public.saved_report (tenant_id, owner_user_id, name, dataset_key, definition_json, is_shared)
    values (app.auth_tenant_id(), v_uid, btrim(p_name), p_dataset_key, p_definition, coalesce(p_is_shared, false))
    returning id into v_id;
  else
    update public.saved_report set name = btrim(p_name), dataset_key = p_dataset_key, definition_json = p_definition, is_shared = coalesce(p_is_shared, false), updated_at = now()
     where id = p_id and owner_user_id = v_uid and tenant_id = app.auth_tenant_id()
     returning id into v_id;
    if v_id is null then
      raise exception 'REPORT_NOT_FOUND' using errcode = 'P0002';
    end if;
  end if;
  return v_id;
end;
$function$;
