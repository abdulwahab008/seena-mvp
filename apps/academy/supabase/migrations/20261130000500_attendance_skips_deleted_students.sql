-- A student moved to the Recycle Bin was still marked present every day: the register's
-- "everyone present except these" fill and its writer took every active enrolment in the
-- section, deleted or not. Both now skip soft-deleted enrolments and students.

CREATE OR REPLACE FUNCTION public.rpc_bulk_mark_attendance(p_section_id uuid, p_date date, p_exceptions jsonb DEFAULT '[]'::jsonb, p_idempotency_key uuid DEFAULT NULL::uuid, p_captured_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id   uuid := app.auth_tenant_id();
  v_section     public.class_section%rowtype;
  v_campus_tz   text;
  v_marks       jsonb;
  v_log         public.attendance_sync_log%rowtype;
  v_captured_at timestamptz;
  v_synced_at   timestamptz := clock_timestamp();
  v_newest      timestamptz;
  v_mark        record;
  v_correction  uuid;
  v_corrections uuid[] := '{}'::uuid[];
  v_skipped     int := 0;
  v_result      public.attendance_sync_result;
  v_error       text;
  v_response    jsonb;
begin
  -- The roster is expanded server-side at SYNC time, not capture time —
  -- a student struck off while the device was offline is dropped by
  -- save_attendance_register()'s own both-tables-active filter, and one
  -- enrolled since capture is defaulted present rather than left unmarked.
  select coalesce(
    jsonb_agg(jsonb_build_object(
      'enrolment_id', e.id,
      'status', coalesce(x.status, 'present'),
      'arrival_time', x.arrival_time,
      'departure_time', x.departure_time
    )),
    '[]'::jsonb
  )
    into v_marks
    from public.enrolment e
    join public.student s on s.id = e.student_id
    left join jsonb_to_recordset(p_exceptions)
      as x(enrolment_id uuid, status public.student_attendance_status, arrival_time time, departure_time time)
      on x.enrolment_id = e.id
   where e.section_id = p_section_id and e.status = 'active' and s.status = 'active' and e.deleted_at is null and s.deleted_at is null;

  if p_idempotency_key is null then
    return public.save_attendance_register(p_section_id, p_date, v_marks);
  end if;

  select * into v_section from public.class_section where id = p_section_id and tenant_id = v_tenant_id;
  if not found then
    raise exception 'SECTION_NOT_FOUND' using errcode = 'P0002';
  end if;

  v_captured_at := coalesce(p_captured_at, v_synced_at);

  -- AC2: serialize every concurrent retry of one key behind the first,
  -- so the loser sees the winner's committed ledger row rather than
  -- racing it into a second write.
  perform pg_advisory_xact_lock(hashtextextended('att-sync:' || p_idempotency_key::text, 0));

  select * into v_log from public.attendance_sync_log where idempotency_key = p_idempotency_key;
  if found then
    if v_log.tenant_id <> v_tenant_id then
      raise exception 'IDEMPOTENCY_KEY_CONFLICT' using errcode = '23505';
    end if;
    -- The ORIGINAL result, verbatim — a replay is indistinguishable from
    -- the call it replays, which is the whole point of AC2.
    return v_log.response;
  end if;

  if public.is_attendance_locked(p_section_id, p_date) then
    v_result := 'rejected_locked';
    v_error := 'attendance_locked';
    select timezone into v_campus_tz from public.campus where id = v_section.campus_id;

    for v_mark in
      select * from jsonb_to_recordset(v_marks) as m(enrolment_id uuid, status public.student_attendance_status)
    loop
      if exists (
        select 1 from public.attendance_day
         where enrolment_id = v_mark.enrolment_id and attendance_date = p_date and status = v_mark.status
      ) then
        continue;
      end if;

      -- request_attendance_correction() allows exactly one pending
      -- request per (enrolment, date) — a second queued submission for
      -- the same locked date skips rather than failing the whole sync.
      if exists (
        select 1 from public.attendance_correction_request
         where enrolment_id = v_mark.enrolment_id and attendance_date = p_date and status = 'pending'
      ) then
        v_skipped := v_skipped + 1;
        continue;
      end if;

      v_correction := public.request_attendance_correction(
        v_mark.enrolment_id,
        p_date,
        v_mark.status,
        'Captured offline at ' || to_char(v_captured_at at time zone v_campus_tz, 'YYYY-MM-DD HH24:MI')
          || ', synced after this date was locked'
      );
      v_corrections := v_corrections || v_correction;
    end loop;

    v_response := jsonb_build_object(
      'result', 'rejected_locked',
      'error', 'attendance_locked',
      'saved', 0,
      'corrections_requested', cardinality(v_corrections),
      'corrections_skipped', v_skipped,
      'correction_ids', to_jsonb(v_corrections)
    );
  else
    select max(marked_at) into v_newest
      from public.attendance_day
     where section_id = p_section_id and attendance_date = p_date;

    if v_newest is not null and v_newest > v_captured_at then
      v_result := 'rejected_stale';
      v_error := 'attendance_stale';
      v_response := jsonb_build_object(
        'result', 'rejected_stale',
        'error', 'attendance_stale',
        'saved', 0,
        'server_marked_at', v_newest
      );
    else
      v_result := 'applied';
      v_response := public.save_attendance_register(p_section_id, p_date, v_marks, v_captured_at, 'offline_sync', v_synced_at)
                    || jsonb_build_object('result', 'applied');
    end if;
  end if;

  insert into public.attendance_sync_log (
    tenant_id, campus_id, section_id, idempotency_key, teacher_id, attendance_date,
    payload, captured_at, synced_at, result, response, error_text
  ) values (
    v_tenant_id, v_section.campus_id, p_section_id, p_idempotency_key, auth.uid(), p_date,
    p_exceptions, v_captured_at, v_synced_at, v_result, v_response, v_error
  );

  return v_response;
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_attendance_register(p_section_id uuid, p_attendance_date date, p_marks jsonb, p_marked_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_source student_attendance_source DEFAULT 'web'::student_attendance_source, p_synced_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id     uuid := app.auth_tenant_id();
  v_section       public.class_section%rowtype;
  v_campus_tz     text;
  v_holiday       text;
  v_policy        jsonb;
  v_mark          record;
  v_arrival       time;
  v_marked_at     timestamptz := coalesce(p_marked_at, clock_timestamp());
  v_saved         int := 0;
begin
  select * into v_section from public.class_section where id = p_section_id and tenant_id = v_tenant_id;
  if not found then
    raise exception 'SECTION_NOT_FOUND' using errcode = 'P0002';
  end if;

  if app.auth_role() not in ('super_admin', 'owner', 'principal') then
    if not exists (
      select 1 from public.section_class_teacher
       where section_id = p_section_id and staff_id = auth.uid() and validity @> p_attendance_date
    ) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  end if;

  v_holiday := app.resolve_attendance_holiday_unscoped(v_section.tenant_id, v_section.campus_id, p_attendance_date);
  if v_holiday is not null then
    raise exception using message = 'HOLIDAY:' || v_holiday, errcode = '55000';
  end if;

  v_policy := app.resolve_attendance_policy_unscoped(v_section.tenant_id, v_section.campus_id, v_section.session_id);
  if v_policy is null then
    raise exception 'POLICY_NOT_CONFIGURED' using errcode = '55000';
  end if;

  if public.is_attendance_locked(p_section_id, p_attendance_date) then
    raise exception 'ATT_LOCKED' using errcode = '55000';
  end if;

  select timezone into v_campus_tz from public.campus where id = v_section.campus_id;

  for v_mark in
    select * from jsonb_to_recordset(p_marks)
      as m(enrolment_id uuid, status public.student_attendance_status, arrival_time time, departure_time time)
  loop
    if not exists (
      select 1 from public.enrolment e join public.student s on s.id = e.student_id
       where e.id = v_mark.enrolment_id and e.section_id = p_section_id and e.status = 'active' and s.status = 'active' and e.deleted_at is null and s.deleted_at is null
    ) then
      continue;
    end if;

    -- FR-G06: an unset arrival_time on a 'late' mark defaults to the
    -- campus wall-clock time the mark was CAPTURED at, not sync time —
    -- v_marked_at is now the honest source for both.
    v_arrival := case
      when v_mark.status = 'late' and v_mark.arrival_time is null then (v_marked_at at time zone v_campus_tz)::time
      else v_mark.arrival_time
    end;

    insert into public.attendance_day (
      tenant_id, campus_id, session_id, section_id, enrolment_id, attendance_date, status, marked_by,
      marked_at, source, synced_at, arrival_time, departure_time
    ) values (
      v_tenant_id, v_section.campus_id, v_section.session_id, p_section_id, v_mark.enrolment_id, p_attendance_date, v_mark.status, auth.uid(),
      v_marked_at, p_source, p_synced_at, v_arrival, v_mark.departure_time
    )
    on conflict (enrolment_id, attendance_date) do update
      set status = excluded.status, marked_by = excluded.marked_by, marked_at = excluded.marked_at,
          source = excluded.source, synced_at = excluded.synced_at,
          arrival_time = excluded.arrival_time, departure_time = excluded.departure_time;

    v_saved := v_saved + 1;
  end loop;

  return jsonb_build_object('saved', v_saved);
end;
$function$;

