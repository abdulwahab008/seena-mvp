-- A teacher's own row of the weekly workload report, for their "My work" page. The full report
-- (get_teacher_workload) stays with leadership, HR and the exam controller; this returns only the
-- caller's own figures, matched through their staff record.

create or replace function public.get_my_teaching_week(p_iso_week text)
returns table (
  timetabled_periods integer, substituted_periods integer, delivered_periods integer, not_delivered_periods integer, contracted_periods integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_iso_week !~ '^[0-9]{4}-W[0-9]{2}$' then
    raise exception 'ISO_WEEK_INVALID' using errcode = '22023';
  end if;
  return query
    select m.timetabled_periods, m.substituted_periods, m.delivered_periods, m.not_delivered_periods, m.contracted_periods
      from public.mv_teacher_weekly_load m
      join public.staff s on s.id = m.staff_id
     where s.user_id = (select auth.uid())
       and m.tenant_id = app.auth_tenant_id()
       and m.iso_week = p_iso_week;
end;
$$;
revoke execute on function public.get_my_teaching_week(text) from public, anon;
grant execute on function public.get_my_teaching_week(text) to authenticated;
