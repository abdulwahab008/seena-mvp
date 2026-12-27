-- Smoke-test fixes (2026-12-01):
-- house names are unique per campus ignoring case; a child can't have two live applications in a session;
-- re-saving a document rule on the same day replaces it instead of leaving two active rules;
-- PTM slots for a teacher can't overlap and a window shorter than one slot is refused;
-- the same PTM (campus, date, title) can't be created twice; the same panel member can't hold two upcoming interviews with one applicant.

CREATE OR REPLACE FUNCTION public.create_house(p_campus_id uuid, p_name text, p_colour_hex text DEFAULT '#3b82f6'::text, p_motto text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid := app.fn_house_staff(p_campus_id, true);
  v_id     uuid;
begin
  if exists (select 1 from public.house where campus_id = p_campus_id and lower(btrim(name)) = lower(btrim(p_name))) then
    raise exception 'HOUSE_NAME_DUPLICATE' using errcode = '23505';
  end if;
  insert into public.house (tenant_id, campus_id, name, colour_hex, motto)
  values (v_tenant, p_campus_id, btrim(p_name), coalesce(p_colour_hex, '#3b82f6'), nullif(btrim(p_motto), ''))
  returning id into v_id;
  return v_id;
exception when unique_violation then
  raise exception 'HOUSE_NAME_DUPLICATE' using errcode = '23505';
end;
$function$;

CREATE OR REPLACE FUNCTION public.fn_submit_application(p_enquiry_id uuid, p_group_applied academic_group DEFAULT NULL::academic_group, p_prev_school text DEFAULT NULL::text, p_prev_class_passed text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_enquiry   public.admission_enquiry%rowtype;
  v_ordinal   smallint;
  v_group     public.academic_group;
  v_seq       int;
  v_app_no    text;
  v_app_id    uuid;
  v_checklist jsonb;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'admissions_officer') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_enquiry from public.admission_enquiry where id = p_enquiry_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'ENQUIRY_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_enquiry.status <> 'open' then
    raise exception 'ENQUIRY_NOT_OPEN' using errcode = '55000';
  end if;

  if exists (
    select 1 from public.admission_application aa
      join public.admission_enquiry e on e.id = aa.enquiry_id
     where aa.tenant_id = v_enquiry.tenant_id and aa.session_id = v_enquiry.session_id
       and aa.status not in ('declined', 'lapsed', 'rejected', 'test_absent')
       and lower(btrim(e.child_name)) = lower(btrim(v_enquiry.child_name))
       and e.dob = v_enquiry.dob and e.phone_e164 = v_enquiry.phone_e164
  ) then
    raise exception 'DUPLICATE_APPLICATION' using errcode = '23505';
  end if;

  select ordinal into v_ordinal from public.class_level where id = v_enquiry.class_applied_id;

  if v_ordinal between 10 and 13 then
    if p_group_applied is null then
      raise exception 'Group is required for classes 9-12' using errcode = '23514';
    end if;
    v_group := p_group_applied;
  else
    v_group := null;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('doc_type', doc_type, 'is_mandatory', is_mandatory, 'min_count', min_count)), '[]'::jsonb)
    into v_checklist
    from app.fn_active_checklist(v_enquiry.campus_id, v_ordinal, null, current_date);

  insert into public.application_no_counter (campus_id, session_id)
  values (v_enquiry.campus_id, v_enquiry.session_id)
  on conflict (campus_id, session_id) do nothing;

  update public.application_no_counter
     set next_seq = next_seq + 1
   where campus_id = v_enquiry.campus_id and session_id = v_enquiry.session_id
  returning next_seq - 1 into v_seq;

  v_app_no := 'APP-' || to_char(now(), 'YYYY') || '-' || lpad(v_seq::text, 5, '0');

  insert into public.admission_application (
    tenant_id, campus_id, session_id, enquiry_id, application_no, class_applied_id, group_applied,
    submitted_by, prev_school, prev_class_passed, checklist_snapshot
  ) values (
    app.auth_tenant_id(), v_enquiry.campus_id, v_enquiry.session_id, p_enquiry_id, v_app_no, v_enquiry.class_applied_id, v_group,
    auth.uid(), p_prev_school, p_prev_class_passed, v_checklist
  )
  returning id into v_app_id;

  update public.admission_enquiry set status = 'converted' where id = p_enquiry_id;

  return v_app_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_document_requirement(p_campus_id uuid, p_min_class_ordinal smallint, p_max_class_ordinal smallint, p_doc_type document_type, p_is_mandatory boolean DEFAULT true, p_min_count smallint DEFAULT 1, p_board board DEFAULT NULL::board, p_effective_from date DEFAULT CURRENT_DATE)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id uuid := app.auth_tenant_id();
  v_id        uuid;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (p_campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not exists (select 1 from public.campus where id = p_campus_id and tenant_id = v_tenant_id) then
    raise exception 'CAMPUS_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_min_class_ordinal > p_max_class_ordinal then
    raise exception 'INVALID_ORDINAL_RANGE' using errcode = '23514';
  end if;
  if p_min_count < 1 then
    raise exception 'MIN_COUNT_MUST_BE_POSITIVE' using errcode = '23514';
  end if;

  delete from public.admission_document_requirement
   where tenant_id = v_tenant_id and campus_id = p_campus_id and doc_type = p_doc_type
     and board is not distinct from p_board and effective_to is null and effective_from = p_effective_from;

  update public.admission_document_requirement
     set effective_to = p_effective_from
   where tenant_id = v_tenant_id and campus_id = p_campus_id and doc_type = p_doc_type
     and board is not distinct from p_board and effective_to is null and effective_from < p_effective_from;

  insert into public.admission_document_requirement (
    tenant_id, campus_id, min_class_ordinal, max_class_ordinal, board, doc_type, is_mandatory, min_count, effective_from
  ) values (
    v_tenant_id, p_campus_id, p_min_class_ordinal, p_max_class_ordinal, p_board, p_doc_type, p_is_mandatory, p_min_count, p_effective_from
  )
  returning id into v_id;

  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.generate_ptm_slots(p_event_id uuid, p_teacher_ids uuid[], p_start_time time without time zone, p_end_time time without time zone)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_e     public.ptm_event%rowtype;
  v_t     uuid;
  v_n     int := 0;
  v_from  timestamptz;
  v_to    timestamptz;
  v_at    timestamptz;
  v_added int;
begin
  select * into v_e from public.ptm_event where id = p_event_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'EVENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('owner', 'super_admin', 'principal', 'vice_principal')
     or (app.auth_role() not in ('owner', 'super_admin') and not (v_e.campus_id = any (app.auth_campus_ids()))) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_end_time <= p_start_time then
    raise exception 'END_BEFORE_START' using errcode = '22023';
  end if;
  if p_teacher_ids is null or cardinality(p_teacher_ids) = 0 or cardinality(p_teacher_ids) > 100 then
    raise exception 'TEACHERS_MUST_BE_1_TO_100' using errcode = '22023';
  end if;
  v_from := ((v_e.event_date + p_start_time) at time zone 'Asia/Karachi');
  v_to := ((v_e.event_date + p_end_time) at time zone 'Asia/Karachi');
  if v_from + make_interval(mins => v_e.slot_minutes) > v_to then
    raise exception 'WINDOW_SHORTER_THAN_SLOT' using errcode = '22023';
  end if;
  foreach v_t in array p_teacher_ids loop
    if not exists (select 1 from public.app_user where user_id = v_t and tenant_id = v_e.tenant_id) then
      raise exception 'TEACHER_NOT_FOUND' using errcode = 'P0002';
    end if;
    v_at := v_from;
    while v_at + make_interval(mins => v_e.slot_minutes) <= v_to loop
      insert into public.ptm_slot (tenant_id, event_id, teacher_id, starts_at, duration_min)
      select v_e.tenant_id, p_event_id, v_t, v_at, v_e.slot_minutes
       where not exists (
         select 1 from public.ptm_slot s
          where s.event_id = p_event_id and s.teacher_id = v_t
            and tstzrange(s.starts_at, s.starts_at + make_interval(mins => s.duration_min), '[)')
                && tstzrange(v_at, v_at + make_interval(mins => v_e.slot_minutes), '[)'))
      on conflict do nothing;
      get diagnostics v_added = row_count;
      v_n := v_n + v_added;
      v_at := v_at + make_interval(mins => v_e.slot_minutes);
    end loop;
  end loop;
  return v_n;
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_ptm_event(p_campus_id uuid, p_title text, p_event_date date, p_start_time time without time zone, p_cutoff_hours integer DEFAULT 24, p_opens_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_slot_minutes integer DEFAULT 10)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid;
  v_start  timestamptz := ((p_event_date + p_start_time) at time zone 'Asia/Karachi');
  v_id     uuid;
begin
  select tenant_id into v_tenant from public.campus where id = p_campus_id and tenant_id = app.auth_tenant_id();
  if v_tenant is null then
    raise exception 'CAMPUS_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('owner', 'super_admin', 'principal', 'vice_principal')
     or (app.auth_role() not in ('owner', 'super_admin') and not (p_campus_id = any (app.auth_campus_ids()))) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_cutoff_hours < 0 or p_cutoff_hours > 24 * 14 then
    raise exception 'CUTOFF_OUT_OF_RANGE' using errcode = '22023';
  end if;
  if exists (select 1 from public.ptm_event where campus_id = p_campus_id and event_date = p_event_date and lower(btrim(title)) = lower(btrim(p_title))) then
    raise exception 'PTM_EVENT_DUPLICATE' using errcode = '23505';
  end if;
  insert into public.ptm_event (tenant_id, campus_id, title, event_date, starts_at, booking_opens_at, booking_cutoff_at, slot_minutes, created_by)
  values (v_tenant, p_campus_id, btrim(p_title), p_event_date, v_start, p_opens_at, v_start - make_interval(hours => p_cutoff_hours), p_slot_minutes, (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.book_interview(p_application_id uuid, p_panel_user_id uuid, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone, p_venue text DEFAULT NULL::text, p_confirm_despite_leave boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id      uuid := app.auth_tenant_id();
  v_staff_id       uuid;
  v_on_leave       boolean;
  v_conflict_no    text;
  v_id             uuid;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'admissions_officer') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_ends_at <= p_starts_at then
    raise exception 'END_MUST_BE_AFTER_START' using errcode = '23514';
  end if;
  if not exists (select 1 from public.admission_application where id = p_application_id and tenant_id = v_tenant_id) then
    raise exception 'APPLICATION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.app_user where user_id = p_panel_user_id and tenant_id = v_tenant_id) then
    raise exception 'PANEL_MEMBER_NOT_FOUND' using errcode = 'P0002';
  end if;

  if exists (select 1 from public.admission_interview
              where application_id = p_application_id and panel_user_id = p_panel_user_id
                and status = 'scheduled' and ends_at > now()) then
    raise exception 'INTERVIEW_ALREADY_BOOKED' using errcode = '23505';
  end if;

  select st.id into v_staff_id from public.staff st where st.user_id = p_panel_user_id and st.tenant_id = v_tenant_id;
  if v_staff_id is not null then
    select exists(
      select 1 from public.leave_application la
       where la.staff_id = v_staff_id and la.status = 'approved'
         and la.from_date <= p_ends_at::date and la.to_date >= p_starts_at::date
    ) into v_on_leave;
    if v_on_leave and not p_confirm_despite_leave then
      raise exception 'PANEL_ON_LEAVE' using errcode = '55006', detail = 'The panel member has approved leave covering this window.';
    end if;
  end if;

  select aa.application_no into v_conflict_no
    from public.admission_interview ai
    join public.admission_application aa on aa.id = ai.application_id
   where ai.panel_user_id = p_panel_user_id and ai.status <> 'cancelled'
     and ai.during && tstzrange(p_starts_at, p_ends_at, '[)')
   limit 1;
  if v_conflict_no is not null then
    raise exception 'PANEL_MEMBER_BUSY' using errcode = '23P01', detail = v_conflict_no;
  end if;

  begin
    insert into public.admission_interview (tenant_id, application_id, panel_user_id, starts_at, ends_at, venue)
    values (v_tenant_id, p_application_id, p_panel_user_id, p_starts_at, p_ends_at, p_venue)
    returning id into v_id;
  exception when exclusion_violation then
    select aa.application_no into v_conflict_no
      from public.admission_interview ai
      join public.admission_application aa on aa.id = ai.application_id
     where ai.panel_user_id = p_panel_user_id and ai.status <> 'cancelled'
       and ai.during && tstzrange(p_starts_at, p_ends_at, '[)')
     limit 1;
    raise exception 'PANEL_MEMBER_BUSY' using errcode = '23P01', detail = coalesce(v_conflict_no, 'unknown');
  end;

  return v_id;
end;
$function$;
