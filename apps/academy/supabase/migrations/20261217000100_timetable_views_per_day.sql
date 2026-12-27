-- Timetable views follow each day's own timing.
-- * section_week_times: a section's school week with each day's own period times, for the parent and student timetables.
-- * timetable_export_payload: adds each school day's own periods (a short Friday prints its own times), and
--   prints only sections of the timetable's own shift, not blank pages for the other shift's.
--
-- A section's school week with each day's own period times, for the parent and student timetables.
-- Parents and students cannot read bell timings directly, so this answers for one section they can see:
-- their own or their child's. One row per lesson day and period; a day with no timing gives one row
-- with no period.
create or replace function public.section_week_times(p_section_id uuid)
returns table (weekday smallint, period_no smallint, start_time time, end_time time)
language sql
stable
security definer
set search_path to ''
as $$
  with sec as (
    select cs.campus_id, cs.shift
      from public.class_section cs
     where cs.id = p_section_id and cs.tenant_id = app.auth_tenant_id()
       and (
         (app.auth_role() not in ('parent', 'student', 'none')
          and (app.auth_role() in ('super_admin', 'owner') or cs.campus_id = any(app.auth_campus_ids())))
         or exists (select 1 from public.enrolment e
                     where e.section_id = cs.id and e.status = 'active'
                       and (e.student_id = any(app.auth_guardian_student_ids()) or e.student_id = public.my_student_id()))
       )
  ),
  day as (
    select (d % 7)::smallint as weekday,
           app.resolve_bell_template_for_weekday_unscoped(sec.campus_id, sec.shift, (d % 7)::smallint) as template_id
      from sec
      join public.campus c on c.id = sec.campus_id
      cross join lateral unnest(c.working_days) d
  )
  select day.weekday, bp.period_no, bp.start_time, bp.end_time
    from day
    left join public.bell_period bp on bp.bell_template_id = day.template_id and bp.kind = 'TEACHING'
$$;

revoke all on function public.section_week_times(uuid) from public, anon;
grant execute on function public.section_week_times(uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.timetable_export_payload(p_job_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id  uuid := app.auth_tenant_id();
  v_role       text := app.auth_role();
  v_job        public.timetable_export_job%rowtype;
  v_version    public.timetable_version%rowtype;
  v_bell_date  date;
  v_template   uuid;
  v_result     jsonb;
begin
  select * into v_job from public.timetable_export_job where id = p_job_id and tenant_id = v_tenant_id;
  if not found then
    raise exception 'JOB_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_job.requested_by is distinct from (select auth.uid())
     and not (
       v_role in ('super_admin', 'owner')
       or (v_role in ('principal', 'vice_principal', 'exam_controller') and v_job.campus_id = any(app.auth_campus_ids()))
     ) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_version from public.timetable_version where id = v_job.timetable_version_id;

  -- Real clock times come from whichever bell template is in force for
  -- this version's own shift — on its effective date if it has one, else
  -- today for a draft being proofread before publication.
  v_bell_date := coalesce(v_version.effective_from, current_date);
  v_template := app.resolve_bell_template_unscoped(v_job.campus_id, v_version.shift, v_bell_date);

  select jsonb_build_object(
    'job', jsonb_build_object(
      'id', v_job.id,
      'layout', v_job.layout,
      'scope_staff_id', v_job.scope_staff_id,
      'scope_section_ids', to_jsonb(v_job.scope_section_ids)
    ),
    'tenant', (
      select jsonb_build_object('name', t.name, 'name_ur', t.name_ur)
        from public.tenant t where t.id = v_tenant_id
    ),
    'campus', (
      select jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name, 'name_ur', c.name_ur)
        from public.campus c where c.id = v_job.campus_id
    ),
    'session', (
      select jsonb_build_object('id', s.id, 'name', s.name)
        from public.academic_session s where s.id = v_version.session_id
    ),
    'version', jsonb_build_object(
      'id', v_version.id,
      'name', v_version.name,
      'version_no', v_version.version_no,
      'status', v_version.status,
      'shift', v_version.shift,
      'effective_from', v_version.effective_from,
      'effective_to', v_version.effective_to
    ),
    'logo_storage_path', (app.resolve_branding_unscoped(v_job.campus_id, 'logo'::public.branding_asset_type)) ->> 'storage_path',
    'periods', coalesce((
      select jsonb_agg(jsonb_build_object('period_no', bp.period_no, 'start_time', bp.start_time, 'end_time', bp.end_time)
                       order by bp.period_no)
        from public.bell_period bp
       where bp.bell_template_id = v_template and bp.kind = 'TEACHING' and bp.period_no is not null
    ), '[]'::jsonb),
    -- Each school day's own periods: a short Friday or a Saturday half-day prints its own times.
    'day_periods', coalesce((
      select jsonb_agg(jsonb_build_object('weekday', d.weekday, 'period_no', bp.period_no, 'start_time', bp.start_time, 'end_time', bp.end_time)
                       order by d.weekday, bp.period_no)
        from (select distinct (w % 7)::smallint as weekday
                from public.campus c, unnest(c.working_days) w where c.id = v_job.campus_id) d
        join public.bell_period bp
          on bp.bell_template_id = app.resolve_bell_template_for_weekday_unscoped(v_job.campus_id, v_version.shift, d.weekday)
         and bp.kind = 'TEACHING' and bp.period_no is not null
    ), '[]'::jsonb),
    'sections', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', cs.id,
               'name', cs.name,
               'medium', cs.medium,
               'class_level_name_en', cl.name_en,
               'class_level_name_ur', cl.name_ur,
               'class_level_ordinal', cl.ordinal
             ) order by cl.ordinal, cs.name)
        from public.class_section cs
        join public.class_level cl on cl.id = cs.class_level_id
       where cs.campus_id = v_job.campus_id
         and cs.session_id = v_version.session_id
         and cs.is_active
         and cs.shift = v_version.shift
         and (v_job.scope_section_ids is null or cs.id = any(v_job.scope_section_ids))
    ), '[]'::jsonb),
    'slots', coalesce((
      select jsonb_agg(jsonb_build_object(
               'section_id', ts.section_id,
               'weekday', ts.weekday,
               'period_no', ts.period_no,
               'subject_code', subj.code,
               'subject_name_en', subj.name_en,
               'subject_name_ur', subj.name_ur,
               'staff_id', ts.staff_id,
               'teacher_name', au.full_name,
               'room_code', r.code,
               'elective_bucket', ts.elective_bucket
             ) order by ts.weekday, ts.period_no)
        from public.timetable_slot ts
        join public.subject subj on subj.id = ts.subject_id
        join public.class_section cs on cs.id = ts.section_id
        left join public.room r on r.id = ts.room_id
        left join public.app_user au on au.user_id = ts.staff_id
       where ts.timetable_version_id = v_job.timetable_version_id
         and (v_job.scope_section_ids is null or ts.section_id = any(v_job.scope_section_ids))
         and (v_job.scope_staff_id is null or ts.staff_id = v_job.scope_staff_id)
         and cs.is_active
    ), '[]'::jsonb),
    -- A scoped teacher is listed whether or not she has a single period in
    -- this version: her sheet is "one A4 page, entirely free" rather than a
    -- zero-page PDF that looks like the export silently failed.
    'teachers', case
      when v_job.scope_staff_id is not null then coalesce((
        select jsonb_agg(jsonb_build_object('id', au.user_id, 'name', au.full_name))
          from public.app_user au where au.user_id = v_job.scope_staff_id
      ), '[]'::jsonb)
      else coalesce((
        select jsonb_agg(distinct jsonb_build_object('id', au.user_id, 'name', au.full_name))
          from public.timetable_slot ts
          join public.app_user au on au.user_id = ts.staff_id
         where ts.timetable_version_id = v_job.timetable_version_id
           and (v_job.scope_section_ids is null or ts.section_id = any(v_job.scope_section_ids))
      ), '[]'::jsonb)
    end
  ) into v_result;

  return v_result;
end;
$function$;
