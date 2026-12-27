-- A member of staff whose role is not a teaching one (an exam controller, the HR manager) can still take
-- classes. "Also teaches" keeps their role and access as they are and puts them in the teacher lists:
-- competency, the Teachers page, class assignment and substitute suggestions.
alter table public.staff add column if not exists also_teaches boolean not null default false;
grant select (also_teaches) on public.staff to authenticated;

-- update_staff_details as in 20261205000200, with also_teaches.
drop function if exists public.update_staff_details(uuid, text, text, public.gender, date, date, text, uuid, uuid, text, text, text, text);
create function public.update_staff_details(
  p_staff_id uuid, p_full_name text, p_full_name_ur text, p_gender public.gender, p_dob date, p_doj date,
  p_contract_type text, p_designation_id uuid, p_department_id uuid,
  p_mobile text, p_alt_mobile text, p_address text, p_emergency_contact text, p_also_teaches boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_staff public.staff := app.fn_assert_staff_manager(p_staff_id, array['super_admin', 'owner', 'principal', 'hr_manager']);
begin
  if nullif(trim(coalesce(p_full_name, '')), '') is null then
    raise exception 'NAME_REQUIRED' using errcode = '22023';
  end if;
  if p_contract_type not in ('permanent', 'contractual', 'visiting') then
    raise exception 'CONTRACT_TYPE_INVALID' using errcode = '22023';
  end if;
  if p_designation_id is not null and not exists (select 1 from public.designation where id = p_designation_id and tenant_id = v_staff.tenant_id) then
    raise exception 'DESIGNATION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_department_id is not null and not exists (select 1 from public.department where id = p_department_id and tenant_id = v_staff.tenant_id) then
    raise exception 'DEPARTMENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  update public.staff
     set full_name = trim(p_full_name), full_name_ur = nullif(trim(coalesce(p_full_name_ur, '')), ''), gender = p_gender,
         dob = p_dob, doj = coalesce(p_doj, doj), contract_type = p_contract_type,
         designation_id = p_designation_id, department_id = p_department_id, also_teaches = coalesce(p_also_teaches, false)
   where id = p_staff_id;

  insert into public.staff_private_contact (staff_id, mobile, alt_mobile, address, emergency_contact)
  values (p_staff_id, nullif(trim(coalesce(p_mobile, '')), ''), nullif(trim(coalesce(p_alt_mobile, '')), ''),
          nullif(trim(coalesce(p_address, '')), ''), nullif(trim(coalesce(p_emergency_contact, '')), ''))
  on conflict (staff_id) do update set
    mobile = excluded.mobile, alt_mobile = excluded.alt_mobile, address = excluded.address,
    emergency_contact = excluded.emergency_contact, updated_at = now();
end;
$$;
revoke execute on function public.update_staff_details(uuid, text, text, public.gender, date, date, text, uuid, uuid, text, text, text, text, boolean) from public, anon;
grant execute on function public.update_staff_details(uuid, text, text, public.gender, date, date, text, uuid, uuid, text, text, text, text, boolean) to authenticated;

-- suggest_substitutes as in 20260801070000, also offering staff who also teach.
CREATE OR REPLACE FUNCTION public.suggest_substitutes(p_slot_id uuid, p_sub_date date)
 RETURNS TABLE(staff_id uuid, full_name text, is_free boolean, can_teach_subject boolean, periods_covered_today integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id      uuid := app.auth_tenant_id();
  v_slot           public.timetable_slot%rowtype;
  v_shift          public.section_shift;
  v_class_level_id uuid;
  v_stream_id      uuid;
  v_self_start     time;
  v_self_end       time;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_slot from public.timetable_slot where id = p_slot_id and tenant_id = v_tenant_id;
  if not found then
    raise exception 'SLOT_NOT_FOUND' using errcode = 'P0002';
  end if;
  -- Verbatim from create_substitution(): this read must not answer for a
  -- slot the write would refuse.
  if app.auth_role() not in ('super_admin', 'owner') and not (v_slot.campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if extract(dow from p_sub_date)::smallint <> v_slot.weekday then
    raise exception 'SUB_DATE_WEEKDAY_MISMATCH' using errcode = '23514';
  end if;

  select tv.shift into v_shift from public.timetable_version tv where tv.id = v_slot.timetable_version_id;
  select cs.class_level_id, cs.stream_id into v_class_level_id, v_stream_id
    from public.class_section cs where cs.id = v_slot.section_id;

  -- This slot's own campus passed the scope check above.
  select bp.start_time, bp.end_time into v_self_start, v_self_end
    from public.bell_period bp
   where bp.bell_template_id = public.resolve_bell_template_for_weekday(v_slot.campus_id, v_shift, v_slot.weekday)
     and bp.period_no = v_slot.period_no;

  return query
    select
      au.user_id,
      au.full_name,
      (
        v_self_start is null
        or (
          not exists (
            select 1 from app.v_slot_clock_time_unscoped vct
             where vct.tenant_id = v_tenant_id and vct.staff_id = au.user_id and vct.weekday = v_slot.weekday
               and vct.slot_id <> v_slot.id
               and public.timerange(vct.start_time, vct.end_time) && public.timerange(v_self_start, v_self_end)
          )
          and not exists (
            select 1
              from public.timetable_substitution other_sub
              join app.v_slot_clock_time_unscoped other_vct on other_vct.slot_id = other_sub.slot_id
             where other_sub.substitute_staff_id = au.user_id
               and other_sub.sub_date = p_sub_date
               and other_sub.status = 'active'
               and other_sub.slot_id <> p_slot_id
               and public.timerange(other_vct.start_time, other_vct.end_time) && public.timerange(v_self_start, v_self_end)
          )
        )
      ) as is_free,
      public.can_teach(au.user_id, v_slot.subject_id, v_class_level_id, v_stream_id) as can_teach_subject,
      (
        select count(*)::int from public.timetable_substitution ts2
         where ts2.substitute_staff_id = au.user_id and ts2.sub_date = p_sub_date and ts2.status = 'active'
      ) as periods_covered_today
    from public.app_user au
   where au.tenant_id = v_tenant_id
     and (au.app_role in ('subject_teacher', 'class_teacher', 'head_of_department')
          or exists (select 1 from public.staff st where st.user_id = au.user_id and st.also_teaches))
     and (v_slot.staff_id is null or au.user_id <> v_slot.staff_id)
    order by 3 desc, 4 desc, 5 asc, au.full_name asc;
end;
$function$

;
