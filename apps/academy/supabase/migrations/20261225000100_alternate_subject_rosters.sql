-- Islamiyat and Ethics registers list only their own students.
-- A subject with an alternate (Islamiyat, with Ethics as its alternate) is taken by Muslim students and
-- by students whose religion isn't recorded; the alternate is taken by students recorded with another
-- religion. Period attendance, exam candidates and the student's day view follow this. Religion can
-- now be set on the student's page.

-- ponytail: one rule for every alternate pair (built for Islamiyat/Ethics); a per-student choice if
-- schools pair other subjects this way.
create or replace function app.fn_takes_subject(p_student_id uuid, p_subject_id uuid)
returns boolean
language sql
stable security definer
set search_path to ''
as $$
  select case
           when sub.alternate_of_subject_id is not null then other_faith
           when exists (select 1 from public.subject a where a.alternate_of_subject_id = sub.id) then not other_faith
           else true
         end
    from public.subject sub
    cross join lateral (
      select coalesce((select nullif(trim(st.religion), '') is not null and lower(trim(st.religion)) !~ '^(islam|muslim)'
                         from public.student st where st.id = p_student_id), false) as other_faith
    ) f
   where sub.id = p_subject_id
$$;

CREATE OR REPLACE FUNCTION public.period_attendance_roster(p_slot_id uuid, p_date date)
 RETURNS TABLE(enrolment_id uuid, student_name text, gr_number text, status student_attendance_status)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_slot public.timetable_slot%rowtype;
  v_session uuid;
begin
  v_slot := app.fn_slot_access(p_slot_id, p_date);
  select v.session_id into v_session from public.timetable_version v where v.id = v_slot.timetable_version_id;
  return query
  select e.id, s.name_en, s.gr_number, ap.status
    from public.enrolment e
    join public.student s on s.id = e.student_id
    left join public.attendance_period ap on ap.enrolment_id = e.id and ap.timetable_slot_id = p_slot_id and ap.attendance_date = p_date
   where e.section_id = v_slot.section_id and e.session_id = v_session
     and e.status = 'active' and e.deleted_at is null and s.deleted_at is null
     and app.fn_takes_subject(e.student_id, v_slot.subject_id)
     and (v_slot.elective_bucket is null
          or exists (select 1 from public.student_elective_choice c
                      where c.student_id = e.student_id and c.session_id = e.session_id and c.class_level_id = e.class_level_id
                        and c.elective_bucket = v_slot.elective_bucket and c.subject_id = v_slot.subject_id))
   order by s.name_en;
end;
$function$;

CREATE OR REPLACE FUNCTION app.fn_exam_subject_candidates(p_exam_subject_id uuid)
 RETURNS TABLE(enrolment_id uuid, student_id uuid, section_id uuid, gr_number text, roll_no integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select e.id, e.student_id, e.section_id, st.gr_number, e.roll_no
    from public.exam_subject es
    join public.class_subject cs on cs.id = es.class_subject_id
    join public.enrolment e
      on e.campus_id = cs.campus_id and e.session_id = cs.session_id and e.class_level_id = cs.class_level_id
     and e.status = 'active' and e.deleted_at is null
    join public.class_section sec on sec.id = e.section_id
    join public.student st on st.id = e.student_id and st.deleted_at is null
   where es.id = p_exam_subject_id
     and (cs.stream_id is null or sec.stream_id = cs.stream_id)
     and app.fn_takes_subject(e.student_id, cs.subject_id)
     and (cs.elective_bucket is null
          or exists (select 1 from public.student_elective_choice c
                      where c.student_id = e.student_id and c.session_id = cs.session_id
                        and c.class_level_id = cs.class_level_id and c.elective_bucket = cs.elective_bucket
                        and c.subject_id = cs.subject_id));
$function$;

CREATE OR REPLACE FUNCTION public.student_timetable(p_enrolment_id uuid, p_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id      uuid := app.auth_tenant_id();
  v_enrolment      public.enrolment%rowtype;
  v_class_level_id uuid;
  v_weekday        smallint;
  v_is_guardian    boolean;
begin
  select * into v_enrolment from public.enrolment where id = p_enrolment_id;
  if not found then
    raise exception 'ENROLMENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  v_is_guardian := v_enrolment.student_id = any(app.auth_guardian_student_ids());
  if not v_is_guardian
     and (v_enrolment.tenant_id <> v_tenant_id
          or (app.auth_role() not in ('super_admin', 'owner') and not (v_enrolment.campus_id = any(app.auth_campus_ids())))) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select class_level_id into v_class_level_id from public.class_section where id = v_enrolment.section_id;
  v_weekday := extract(dow from p_date)::smallint;

  return coalesce(
    (
      select jsonb_agg(jsonb_build_object(
               'slot_id', ts.id,
               'period_no', ts.period_no,
               'subject_code', subj.code,
               'subject_name_en', subj.name_en,
               'subject_name_ur', subj.name_ur,
               'teacher_name', app.display_name_for_user(ts.staff_id),
               'room_code', r.code,
               'elective_bucket', ts.elective_bucket
             ) order by ts.period_no)
        from public.timetable_slot ts
        join public.timetable_version tv on tv.id = ts.timetable_version_id
         and tv.status in ('PUBLISHED', 'SUPERSEDED') and tv.validity @> p_date
        join public.subject subj on subj.id = ts.subject_id
        left join public.room r on r.id = ts.room_id
       where ts.section_id = v_enrolment.section_id and ts.weekday = v_weekday
         and (
           ts.parallel_group_id is null
           or (ts.elective_bucket is null and app.fn_takes_subject(v_enrolment.student_id, ts.subject_id))
           or exists (
             select 1 from public.student_elective_choice sec
              where sec.student_id = v_enrolment.student_id and sec.session_id = v_enrolment.session_id
                and sec.class_level_id = v_class_level_id and sec.elective_bucket = ts.elective_bucket
                and sec.subject_id = ts.subject_id
           )
         )
    ),
    '[]'::jsonb
  );
end;
$function$;

create or replace function public.set_student_religion(p_student_id uuid, p_religion text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_campus uuid;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'admissions_officer') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select campus_id into v_campus from public.student where id = p_student_id and tenant_id = app.auth_tenant_id() and deleted_at is null;
  if v_campus is null then
    raise exception 'STUDENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (v_campus = any (app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  update public.student set religion = nullif(trim(p_religion), '') where id = p_student_id;
end;
$$;
revoke all on function public.set_student_religion(uuid, text) from public, anon;
grant execute on function public.set_student_religion(uuid, text) to authenticated;
