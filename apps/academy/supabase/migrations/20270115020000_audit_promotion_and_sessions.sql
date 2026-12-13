-- Promotion, sessions and three small scope gaps (audit findings ACAD-11, ACAD-15, ACAD-16).
--
-- What was wrong
--   * Promotion ignored the promotion decisions recorded after the annual result. Every pupil was
--     set to "promote"; a detained pupil then failed inside the run, and the failure was counted as
--     "held" on a run that showed as finished.
--   * Anything that went wrong inside a run (no section in the new year, for instance) was counted
--     with the pupils held on purpose, so the two could not be told apart.
--   * The current session could be switched with pupils still not moved, with no check and no
--     warning. A principal could switch the session of a campus that is not theirs. A session for
--     the whole school could not be made current at all.
--   * Roll numbers: a principal could set them in any campus, a class teacher in any section, and
--     any number was accepted.
--   * Admission offers: any validity and any new expiry date were accepted, in any campus.
--
-- What this file does
--   * Starting a promotion run reads the recorded decisions: detained pupils are set to repeat the
--     class, pupils whose decision is still pending are held until it is made. Changing such a pupil
--     to "promote" or "pass out" by hand is refused; the Principal overrides the decision first.
--   * Failures inside a run are counted on their own (failed_count), apart from deliberate holds.
--   * Switching the current session is checked first. If pupils have not been moved, a promotion
--     run is still open, or the new year has no sections, the switch needs an explicit confirmation.
--     Two sessions of one campus may still share up to 90 days, as before: admissions for the next
--     year open before this one ends. A whole-school session beside a campus's own session is also
--     left as it is; a school with one campus on a different calendar depends on it.
--   * Campus scope and sensible limits for roll numbers and admission offers.

set lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------
-- 1. Promotion runs
-- ---------------------------------------------------------------------------------------------

alter table public.session_rollover_run
  add column if not exists failed_count integer not null default 0;

comment on column public.session_rollover_run.failed_count is
  'Pupils the run could not move because something went wrong (for example no section in the new year). Deliberate holds are in held_count.';

-- Runs finished before this file counted failures as holds: move them to the right column.
with f as (
  select d.run_id, count(*)::int as n
    from public.session_rollover_decision d
   where d.decision <> 'hold' and d.error_code is not null and d.processed_at is not null and d.new_enrolment_id is null
   group by d.run_id
)
update public.session_rollover_run r
   set failed_count = f.n, held_count = greatest(r.held_count - f.n, 0)
  from f
 where f.run_id = r.id;

create or replace function public.rollover_run_summary(p_run_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'run_id', r.id, 'status', r.status,
    'total_count', r.total_count, 'processed_count', r.processed_count,
    'created_count', r.created_count, 'already_existing_count', r.already_existing_count,
    'promoted_count', r.promoted_count, 'retained_count', r.retained_count,
    'passed_out_count', r.passed_out_count, 'held_count', r.held_count, 'failed_count', r.failed_count,
    'is_no_op', r.is_no_op, 'started_at', r.started_at, 'finished_at', r.finished_at
  )
  from public.session_rollover_run r
  where r.id = p_run_id
    and r.tenant_id = app.auth_tenant_id()
    and (app.auth_role() in ('super_admin', 'owner') or r.campus_id = any(app.auth_campus_ids()));
$$;

-- A new run starts from the recorded promotion decisions.
CREATE OR REPLACE FUNCTION public.start_session_rollover(p_campus_id uuid, p_from_session_id uuid, p_to_session_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id     uuid := app.auth_tenant_id();
  v_run_id        uuid;
  v_existing_run  uuid;
  v_total         int := 0;
  v_enrol         record;
  v_target_class  uuid;
  v_decision      public.rollover_decision;
  v_error_code    text;
  v_has_higher    boolean;
  v_result        public.promotion_decision_type;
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
  if not exists (select 1 from public.academic_session where id = p_from_session_id and tenant_id = v_tenant_id) then
    raise exception 'FROM_SESSION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.academic_session where id = p_to_session_id and tenant_id = v_tenant_id) then
    raise exception 'TO_SESSION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_from_session_id = p_to_session_id then
    raise exception 'SAME_SESSION' using errcode = '22023';
  end if;

  -- A run already in flight for this exact tuple is resumed, not
  -- duplicated — protects against a Principal double-clicking "Start"
  -- before the first click's decisions finish generating.
  select id into v_existing_run
    from public.session_rollover_run
   where tenant_id = v_tenant_id and campus_id = p_campus_id
     and from_session_id = p_from_session_id and to_session_id = p_to_session_id
     and status in ('pending', 'running')
   limit 1;
  if v_existing_run is not null then
    return public.rollover_run_summary(v_existing_run);
  end if;

  insert into public.session_rollover_run (tenant_id, campus_id, from_session_id, to_session_id, started_by)
  values (v_tenant_id, p_campus_id, p_from_session_id, p_to_session_id, auth.uid())
  returning id into v_run_id;

  for v_enrol in
    select e.id as enrolment_id, e.student_id, e.class_level_id, cl.ordinal
      from public.enrolment e
      join public.student s on s.id = e.student_id
      join public.class_level cl on cl.id = e.class_level_id
     where e.tenant_id = v_tenant_id and e.campus_id = p_campus_id and e.session_id = p_from_session_id
       and e.status = 'active' and e.deleted_at is null
       and s.status = 'active' and s.deleted_at is null
  loop
    v_target_class := null;
    v_error_code := null;

    -- The decision recorded after the annual result, when there is one.
    select d.decision into v_result
      from public.promotion_decision d
     where d.enrolment_id = v_enrol.enrolment_id
     order by d.evaluated_at desc
     limit 1;

    if v_result is distinct from 'detained' and v_result is distinct from 'pending' then
      select id into v_target_class from public.class_level
       where tenant_id = v_tenant_id and ordinal = v_enrol.ordinal + 1 and is_active;
    end if;

    if v_result = 'detained' then
      -- repeats the class
      v_decision := 'retain';
      v_target_class := v_enrol.class_level_id;
    elsif v_result = 'pending' then
      -- nothing is decided for this pupil yet
      v_decision := 'hold';
      v_error_code := 'PROMOTION_PENDING';
    elsif v_target_class is not null then
      v_decision := 'promote';
    else
      select exists (
        select 1 from public.class_level
         where tenant_id = v_tenant_id and ordinal > v_enrol.ordinal and is_active
      ) into v_has_higher;

      if v_has_higher then
        v_decision := 'hold';
        v_error_code := 'NO_TARGET_CLASS';
      else
        v_decision := 'pass_out';
      end if;
    end if;

    insert into public.session_rollover_decision (
      run_id, student_id, source_enrolment_id, decision, target_class_id, error_code
    ) values (
      v_run_id, v_enrol.student_id, v_enrol.enrolment_id, v_decision, v_target_class, v_error_code
    );

    v_total := v_total + 1;
  end loop;

  update public.session_rollover_run set total_count = v_total where id = v_run_id;

  return public.rollover_run_summary(v_run_id);
end;
$function$;

-- A detained or undecided pupil cannot be set to promote or pass out by hand.
CREATE OR REPLACE FUNCTION public.set_rollover_decision(p_run_id uuid, p_student_id uuid, p_decision rollover_decision, p_target_class_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_run              public.session_rollover_run%rowtype;
  v_decision_row     public.session_rollover_decision%rowtype;
  v_source_class_id  uuid;
  v_source_ordinal   smallint;
  v_target_class_id  uuid;
  v_error_code       text;
  v_result           public.promotion_decision_type;
begin
  select * into v_run from public.session_rollover_run where id = p_run_id;
  if not found or v_run.tenant_id <> app.auth_tenant_id() then
    raise exception 'RUN_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (v_run.campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_run.status = 'completed' then
    raise exception 'RUN_ALREADY_COMPLETED' using errcode = '55000';
  end if;

  select * into v_decision_row from public.session_rollover_decision
   where run_id = p_run_id and student_id = p_student_id;
  if not found then
    raise exception 'DECISION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_decision_row.processed_at is not null then
    raise exception 'DECISION_ALREADY_PROCESSED' using errcode = '55000';
  end if;

  select class_level_id into v_source_class_id from public.enrolment where id = v_decision_row.source_enrolment_id;
  select ordinal into v_source_ordinal from public.class_level where id = v_source_class_id;

  -- A pupil who was detained, or whose decision is still pending, cannot be moved up from this
  -- screen: the Principal overrides the promotion decision with a reason first.
  select d.decision into v_result
    from public.promotion_decision d
   where d.enrolment_id = v_decision_row.source_enrolment_id
   order by d.evaluated_at desc
   limit 1;
  if v_result in ('detained', 'pending') and p_decision in ('promote', 'pass_out') then
    raise exception 'PROMOTION_BLOCKED' using errcode = '23514',
      detail = format('The promotion decision recorded for this student is %s.', v_result),
      hint = 'Retain or hold the student, or have the Principal override the promotion decision with a reason.';
  end if;

  v_target_class_id := null;
  v_error_code := null;

  if p_decision = 'promote' then
    if p_target_class_id is not null then
      -- An explicit target class is caller-supplied input to a SECURITY
      -- DEFINER function, so it gets the same tenant check every other
      -- caller-supplied id in this schema gets (FR-A12 / the
      -- security_definer_campus_scope_audit convention) rather than
      -- being trusted because it has a valid FK.
      if not exists (
        select 1 from public.class_level
         where id = p_target_class_id and tenant_id = v_run.tenant_id and is_active
      ) then
        raise exception 'TARGET_CLASS_NOT_FOUND' using errcode = 'P0002';
      end if;
      v_target_class_id := p_target_class_id;
    else
      select id into v_target_class_id from public.class_level
       where tenant_id = v_run.tenant_id and is_active and ordinal = v_source_ordinal + 1;
    end if;
    if v_target_class_id is null then
      v_error_code := 'NO_TARGET_CLASS';
    end if;
  elsif p_decision = 'retain' then
    v_target_class_id := v_source_class_id;
  elsif p_decision = 'hold' then
    v_error_code := coalesce(v_decision_row.error_code, 'MANUAL_HOLD');
  end if;
  -- pass_out: target_class_id and error_code both stay null.

  update public.session_rollover_decision
     set decision = p_decision, target_class_id = v_target_class_id, target_section_id = null, error_code = v_error_code
   where id = v_decision_row.id;
end;
$function$;

-- Failures inside a run are counted on their own.
CREATE OR REPLACE FUNCTION public.execute_rollover_batch(p_run_id uuid, p_limit integer DEFAULT 200)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_run               public.session_rollover_run%rowtype;
  v_dec               record;
  v_target_section    uuid;
  v_target_class_id   uuid;
  v_new_enrolment_id  uuid;
  v_gender            public.gender;
  v_now               timestamptz := clock_timestamp();
  v_error_text        text;
  v_batch_processed   int := 0;
  v_promoted          int := 0;
  v_retained          int := 0;
  v_passed_out        int := 0;
  v_held              int := 0;
  v_failed            int := 0;
  v_created           int := 0;
  v_already_existing  int := 0;
begin
  select * into v_run from public.session_rollover_run where id = p_run_id;
  if not found or v_run.tenant_id <> app.auth_tenant_id() then
    raise exception 'RUN_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (v_run.campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if v_run.status = 'completed' then
    return public.rollover_run_summary(p_run_id) || jsonb_build_object('batch_processed', 0);
  end if;

  -- Serializes concurrent batch calls against the SAME run — two browser
  -- tabs (or a retried request racing the original) both driving the same
  -- run_id must never double-process a decision row.
  perform pg_advisory_xact_lock(hashtextextended('rollover-run:' || p_run_id::text, 0));

  if v_run.status = 'pending' then
    update public.session_rollover_run set status = 'running', started_at = v_now where id = p_run_id;
  end if;

  for v_dec in
    select d.* from public.session_rollover_decision d
     where d.run_id = p_run_id and d.processed_at is null
     order by d.created_at
     limit p_limit
  loop
    begin
      if v_dec.decision = 'hold' then
        update public.session_rollover_decision set processed_at = v_now where id = v_dec.id;
        v_held := v_held + 1;

      elsif v_dec.decision = 'pass_out' then
        perform public.fn_change_student_status(
          v_dec.student_id, 'passed_out'::public.student_status, 'graduation'::public.status_reason_code,
          current_date, 'Session rollover: pass out', false
        );
        update public.session_rollover_decision set processed_at = v_now where id = v_dec.id;
        v_passed_out := v_passed_out + 1;

      else
        -- promote or retain: idempotent re-run check first — a prior run
        -- (or a prior, crashed attempt at THIS run) may already have
        -- created this student's enrolment in the target session.
        select id into v_new_enrolment_id
          from public.enrolment
         where student_id = v_dec.student_id and session_id = v_run.to_session_id and deleted_at is null;

        if v_new_enrolment_id is not null then
          update public.session_rollover_decision
             set processed_at = v_now, new_enrolment_id = v_new_enrolment_id
           where id = v_dec.id;
          v_already_existing := v_already_existing + 1;
        else
          v_target_class_id := v_dec.target_class_id;
          if v_dec.decision = 'retain' and v_target_class_id is null then
            select class_level_id into v_target_class_id from public.enrolment where id = v_dec.source_enrolment_id;
          end if;
          if v_target_class_id is null then
            raise exception 'NO_TARGET_CLASS';
          end if;

          select gender into v_gender from public.student where id = v_dec.student_id;

          -- Least-filled active section for the target class/session/
          -- campus, gender-restriction aware — same greedy rule
          -- fn_auto_balance_sections already uses (FR-C02).
          select cs.id into v_target_section
            from public.class_section cs
            left join (
              select section_id, count(*) as c from public.enrolment
               where status = 'active' and deleted_at is null group by section_id
            ) cnt on cnt.section_id = cs.id
           where cs.class_level_id = v_target_class_id and cs.session_id = v_run.to_session_id
             and cs.campus_id = v_run.campus_id and cs.is_active
             and (cs.gender_restriction is null or cs.gender_restriction = v_gender)
           order by (cs.capacity - coalesce(cnt.c, 0)) desc, cs.name asc
           limit 1;

          if v_target_section is null then
            raise exception 'NO_TARGET_SECTION';
          end if;

          v_new_enrolment_id := public.enrol_student(v_target_section, v_dec.student_id);
          update public.enrolment set previous_enrolment_id = v_dec.source_enrolment_id where id = v_new_enrolment_id;

          update public.session_rollover_decision
             set processed_at = v_now, new_enrolment_id = v_new_enrolment_id,
                 target_class_id = v_target_class_id, target_section_id = v_target_section
           where id = v_dec.id;
          v_created := v_created + 1;
        end if;

        if v_dec.decision = 'promote' then
          v_promoted := v_promoted + 1;
        else
          v_retained := v_retained + 1;
        end if;
      end if;

    exception
      when others then
        get stacked diagnostics v_error_text = message_text;
        update public.session_rollover_decision
           set processed_at = v_now, error_code = left(v_error_text, 200)
         where id = v_dec.id;
        -- something went wrong for this pupil: counted apart from the pupils held on purpose
        v_failed := v_failed + 1;
    end;

    v_batch_processed := v_batch_processed + 1;
  end loop;

  update public.session_rollover_run
     set processed_count         = processed_count + v_batch_processed,
         promoted_count          = promoted_count + v_promoted,
         retained_count          = retained_count + v_retained,
         passed_out_count        = passed_out_count + v_passed_out,
         held_count              = held_count + v_held,
         failed_count            = failed_count + v_failed,
         created_count           = created_count + v_created,
         already_existing_count  = already_existing_count + v_already_existing
   where id = p_run_id;

  update public.session_rollover_run
     set status = 'completed', finished_at = v_now, is_no_op = (created_count = 0)
   where id = p_run_id and processed_count >= total_count and status <> 'completed';

  perform app.fn_carry_allocations_forward(v_run.tenant_id);

  return public.rollover_run_summary(p_run_id) || jsonb_build_object('batch_processed', v_batch_processed);
end;
$function$;

-- ---------------------------------------------------------------------------------------------
-- 2. Switching the current session
-- ---------------------------------------------------------------------------------------------

-- What switching to this session would leave behind. The screen shows it before asking, and the
-- switch itself refuses to go ahead on a warning unless it is confirmed.
create or replace function public.session_switch_check(p_session_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tenant_id  uuid := app.auth_tenant_id();
  v_target     public.academic_session%rowtype;
  v_current    public.academic_session%rowtype;
  v_not_moved  int := 0;
  v_open_runs  int := 0;
  v_target_sections  int := 0;
  v_current_sections int := 0;
begin
  if v_tenant_id is null or app.auth_role() not in ('owner', 'principal', 'super_admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_target from public.academic_session where id = p_session_id and tenant_id = v_tenant_id;
  if not found then
    raise exception 'SESSION_NOT_FOUND' using errcode = 'P0002';
  end if;
  -- A session of the whole school belongs to the owner; a campus's session to its own principal.
  if app.auth_role() not in ('super_admin', 'owner')
     and (v_target.campus_id is null or not (v_target.campus_id = any (app.auth_campus_ids()))) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_current
    from public.academic_session
   where tenant_id = v_tenant_id
     and campus_id is not distinct from v_target.campus_id
     and is_current
     and id <> p_session_id
   limit 1;

  if v_current.id is not null then
    select count(distinct e.student_id)::int into v_not_moved
      from public.enrolment e
      join public.student s on s.id = e.student_id
     where e.session_id = v_current.id and e.status = 'active' and e.deleted_at is null
       and s.status = 'active' and s.deleted_at is null
       and not exists (
         select 1 from public.enrolment n
          where n.student_id = e.student_id and n.session_id = p_session_id and n.deleted_at is null
       );

    select count(*)::int into v_open_runs
      from public.session_rollover_run r
     where r.from_session_id = v_current.id and r.status in ('pending', 'running');

    select count(*)::int into v_current_sections
      from public.class_section cs where cs.session_id = v_current.id and cs.is_active;
  end if;

  select count(*)::int into v_target_sections
    from public.class_section cs where cs.session_id = p_session_id and cs.is_active;

  return jsonb_build_object(
    'already_current', v_target.is_current,
    'target_name', v_target.name,
    'starts_on', v_target.starts_on,
    'ends_on', v_target.ends_on,
    'current_session_id', v_current.id,
    'current_session_name', v_current.name,
    'students_not_moved', v_not_moved,
    'open_runs', v_open_runs,
    'target_sections', v_target_sections,
    'needs_confirm', (not v_target.is_current)
                     and (v_not_moved > 0 or v_open_runs > 0 or (v_target_sections = 0 and v_current_sections > 0))
  );
end;
$$;

revoke execute on function public.session_switch_check(uuid) from public, anon;
grant execute on function public.session_switch_check(uuid) to authenticated, service_role;

-- The one-argument form is replaced by one that takes the confirmation; a call with only the
-- session still works and is refused when there is something to confirm.
drop function if exists public.set_current_session(uuid);

create or replace function public.set_current_session(p_session_id uuid, p_confirm boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id uuid := app.auth_tenant_id();
  v_campus_id uuid;
  v_check     jsonb;
begin
  -- role, school and campus are checked here
  v_check := public.session_switch_check(p_session_id);

  if (v_check ->> 'needs_confirm')::boolean and not coalesce(p_confirm, false) then
    raise exception 'SESSION_SWITCH_NEEDS_CONFIRM' using errcode = '55000',
      detail = format('%s pupils not moved, %s promotion runs open, %s sections in the new session.',
                      v_check ->> 'students_not_moved', v_check ->> 'open_runs', v_check ->> 'target_sections');
  end if;

  select campus_id into v_campus_id from public.academic_session where id = p_session_id and tenant_id = v_tenant_id;

  update public.academic_session
     set is_current = false, status = 'closed'
   where tenant_id = v_tenant_id
     and campus_id is not distinct from v_campus_id
     and is_current
     and id <> p_session_id;

  update public.academic_session
     set is_current = true, status = 'active'
   where id = p_session_id;

  perform app.fn_carry_allocations_forward(v_tenant_id);
end;
$$;

revoke execute on function public.set_current_session(uuid, boolean) from public, anon;
grant execute on function public.set_current_session(uuid, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- 3. Roll numbers and admission offers
-- ---------------------------------------------------------------------------------------------

-- A principal in their own campus, a class teacher in their own section.
create or replace function app.fn_can_set_roll_numbers(p_section_id uuid, p_campus_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when app.auth_role() in ('super_admin', 'owner') then true
    when app.auth_role() = 'principal' then p_campus_id = any (app.auth_campus_ids())
    when app.auth_role() = 'class_teacher' then exists (
      select 1 from public.section_class_teacher t
       where t.section_id = p_section_id and t.staff_id = auth.uid() and t.validity @> app.fn_karachi_today()
    )
    else false
  end;
$$;

revoke execute on function app.fn_can_set_roll_numbers(uuid, uuid) from public, anon;

create or replace function public.fn_set_roll_no(p_enrolment_id uuid, p_roll_no integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_enrol public.enrolment%rowtype;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'class_teacher') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_enrol from public.enrolment where id = p_enrolment_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'ENROLMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not app.fn_can_set_roll_numbers(v_enrol.section_id, v_enrol.campus_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_roll_no is not null and (p_roll_no < 1 or p_roll_no > 9999) then
    raise exception 'ROLL_NO_INVALID' using errcode = '23514';
  end if;

  update public.enrolment set roll_no = p_roll_no where id = p_enrolment_id;
end;
$$;

-- Re-numbering a section follows the same scope.
CREATE OR REPLACE FUNCTION public.fn_resequence_roll_numbers(p_section_id uuid, p_session_id uuid, p_strategy text DEFAULT 'alphabetical'::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ids       uuid[];
  v_old_rolls int[];
  v_new_roll  int := 0;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'class_teacher') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_strategy <> 'alphabetical' then
    raise exception 'UNKNOWN_STRATEGY' using errcode = '22023';
  end if;
  if not exists (select 1 from public.class_section where id = p_section_id and tenant_id = app.auth_tenant_id()) then
    raise exception 'SECTION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not app.fn_can_set_roll_numbers(p_section_id, (select campus_id from public.class_section where id = p_section_id)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select array_agg(e.id order by s.name_en), array_agg(e.roll_no order by s.name_en)
    into v_ids, v_old_rolls
    from public.enrolment e
    join public.student s on s.id = e.student_id
   where e.section_id = p_section_id and e.session_id = p_session_id and e.status = 'active';

  update public.enrolment set roll_no = null
   where section_id = p_section_id and session_id = p_session_id and status = 'active';

  for i in 1 .. coalesce(array_length(v_ids, 1), 0) loop
    v_new_roll := i;
    if v_old_rolls[i] is distinct from v_new_roll then
      insert into public.roll_number_change_log (enrolment_id, old_roll_no, new_roll_no, strategy, changed_by)
      values (v_ids[i], v_old_rolls[i], v_new_roll, p_strategy, auth.uid());
    end if;
    update public.enrolment set roll_no = v_new_roll where id = v_ids[i];
  end loop;

  return v_new_roll;
end;
$function$;

-- An offer is issued in the caller's own campus and is valid for 1 to 90 days.
CREATE OR REPLACE FUNCTION public.fn_issue_offer(p_application_id uuid, p_admission_fee_amount numeric, p_valid_days integer DEFAULT 7)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_app      public.admission_application%rowtype;
  v_available int;
  v_offer_id uuid;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'admissions_officer') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_app from public.admission_application where id = p_application_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'APPLICATION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (v_app.campus_id = any (app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_valid_days is null or p_valid_days < 1 or p_valid_days > 90 then
    raise exception 'OFFER_VALID_DAYS_INVALID' using errcode = '22023';
  end if;
  if v_app.status in ('rejected', 'withdrawn', 'enrolled') then
    raise exception 'APPLICATION_CLOSED' using errcode = '55000';
  end if;

  if not public.fn_application_docs_complete(p_application_id) then
    raise exception 'DOCUMENTS_INCOMPLETE' using errcode = '55000';
  end if;

  v_available := app.fn_available_seats(v_app.class_applied_id, v_app.session_id, v_app.campus_id);
  -- A waitlisted applicant promoted to offer_pending already holds a seat; that hold is theirs to use.
  if exists (select 1 from public.admission_waitlist where application_id = p_application_id and status = 'offer_pending') then
    v_available := v_available + 1;
  end if;
  if v_available <= 0 then
    raise exception 'NO_SEATS_AVAILABLE'
      using errcode = '23514', detail = format('class_level_id=%s session_id=%s', v_app.class_applied_id, v_app.session_id);
  end if;

  insert into public.admission_offer (tenant_id, application_id, class_level_id, admission_fee_amount, issued_by, expires_at)
  values (
    app.auth_tenant_id(), p_application_id, v_app.class_applied_id, p_admission_fee_amount, auth.uid(),
    ((((now() at time zone 'Asia/Karachi')::date + p_valid_days) + time '23:59:59') at time zone 'Asia/Karachi')
  )
  returning id into v_offer_id;

  -- The seat is now held by the offer, so the waitlist hold is released rather than counted twice.
  update public.admission_waitlist
     set status = 'withdrawn', removed_at = now(), removal_reason = 'Offer issued', removed_by = auth.uid()
   where application_id = p_application_id and status = 'offer_pending';

  update public.admission_application set status = 'offered' where id = p_application_id;

  return v_offer_id;
end;
$function$;

-- A new expiry date is in the future and at most 180 days away, in the caller's own campus.
create or replace function public.fn_extend_offer(p_offer_id uuid, p_new_expires_at timestamptz, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_campus_id uuid;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select a.campus_id into v_campus_id
    from public.admission_offer o
    join public.admission_application a on a.id = o.application_id
   where o.id = p_offer_id and o.status = 'issued' and o.tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'OFFER_NOT_EXTENDABLE' using errcode = '55000';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (v_campus_id = any (app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_new_expires_at is null or p_new_expires_at <= now() or p_new_expires_at > now() + interval '180 days' then
    raise exception 'OFFER_EXPIRY_INVALID' using errcode = '22008';
  end if;

  update public.admission_offer
     set expires_at = p_new_expires_at, extended_by = auth.uid(), extension_reason = p_reason
   where id = p_offer_id and status = 'issued' and tenant_id = app.auth_tenant_id();

  if not found then
    raise exception 'OFFER_NOT_EXTENDABLE' using errcode = '55000';
  end if;
end;
$$;
