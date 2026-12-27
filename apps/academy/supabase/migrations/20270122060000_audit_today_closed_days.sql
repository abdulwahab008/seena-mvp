-- ============================================================================
-- The principal's Today screen knows when the campus is closed.
--
-- What was wrong
--   On a weekly day off or a holiday, "Sections that have not marked
--   attendance" listed every section of the campus, each with a link to a
--   register that then said "This is not a school day for this campus, so
--   there is no register to take." fn_unmarked_sections looked only for
--   sections with no attendance that day; the school days and holidays that
--   the register itself obeys (app.fn_is_school_day, audit ACAD-08) were never
--   asked.
--
-- What this does
--   1. app.fn_campus_closed_reason(campus, date) says why a campus of the
--      caller's own school has no register on a day: 'holiday:<name>' on a
--      holiday, 'weekly_off' on a day that is not one of its school days, and
--      null on a school day (or for a campus of another school).
--   2. v_principal_today gains a last column, closed_reason, for today.
--   3. fn_unmarked_sections returns no sections on a day the campus is
--      closed: there is nothing for anyone to mark.
-- ============================================================================

create or replace function app.fn_campus_closed_reason(p_campus_id uuid, p_date date)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when x.holiday is not null then 'holiday:' || x.holiday
           when not app.fn_is_school_day(c.tenant_id, c.id, p_date) then 'weekly_off'
         end
    from public.campus c
    cross join lateral (select app.resolve_attendance_holiday_unscoped(c.tenant_id, c.id, p_date) as holiday) x
   where c.id = p_campus_id
     and c.tenant_id = app.auth_tenant_id();
$$;

revoke execute on function app.fn_campus_closed_reason(uuid, date) from public, anon;
grant execute on function app.fn_campus_closed_reason(uuid, date) to authenticated;

-- The same columns in the same order as before, with closed_reason added at the end.
create or replace view public.v_principal_today with (security_invoker = true) as
select c.id as campus_id, c.tenant_id, app.fn_karachi_today() as on_date,
       (select count(*) from public.class_section s where s.campus_id = c.id and s.is_active)::int as sections_total,
       (select count(distinct a.section_id) from public.attendance_day a where a.campus_id = c.id and a.attendance_date = app.fn_karachi_today())::int as sections_marked,
       (select count(*) from public.attendance_day a where a.campus_id = c.id and a.attendance_date = app.fn_karachi_today() and a.status = 'absent')::int as absent_count,
       (select coalesce(sum(case when fl.entry_type = 'payment' and fl.direction = 'credit' then fl.amount_paisa else 0 end), 0)
               - coalesce(sum(case when fl.entry_type = 'reversal'
                                    and exists (select 1 from public.fee_ledger o where o.id = fl.reversal_of_id and o.entry_type = 'payment')
                                   then fl.amount_paisa else 0 end), 0)
          from public.fee_ledger fl
         where fl.campus_id = c.id and fl.value_date = app.fn_karachi_today())::bigint as collected_today_paisa,
       (select count(*) from public.payment_intent i where i.campus_id = c.id and i.status = 'pending')::int as pending_online_count,
       app.fn_campus_closed_reason(c.id, app.fn_karachi_today()) as closed_reason
  from public.campus c
 where c.deleted_at is null;

create or replace function public.fn_unmarked_sections(p_campus_id uuid, p_on_date date default null)
returns table (section_id uuid, section_name text, class_name text, class_teacher_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_date date := coalesce(p_on_date, app.fn_karachi_today());
begin
  if not app.fn_can_see_principal_today(p_campus_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  -- A closed day has no register to take, so no section is behind.
  if app.fn_campus_closed_reason(p_campus_id, v_date) is not null then
    return;
  end if;

  return query
  select s.id, s.name, cl.name_en,
         (select u.full_name
            from public.section_class_teacher t
            join public.app_user u on u.user_id = t.staff_id
           where t.section_id = s.id and t.effective_from <= v_date and (t.effective_to is null or t.effective_to >= v_date)
           order by t.effective_from desc limit 1)
    from public.class_section s
    join public.class_level cl on cl.id = s.class_level_id
   where s.campus_id = p_campus_id and s.is_active
     and not exists (select 1 from public.attendance_day a where a.section_id = s.id and a.attendance_date = v_date)
   order by cl.ordinal, s.name;
end;
$$;

revoke execute on function public.fn_unmarked_sections(uuid, date) from public, anon;
grant execute on function public.fn_unmarked_sections(uuid, date) to authenticated;
