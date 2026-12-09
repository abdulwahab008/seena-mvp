-- ============================================================================
-- Audit fix ACAD-01 / DB-09: one answer to "which class is this student in?"
--
-- What was wrong
--   Promotion (execute_rollover_batch) gives every student a new enrolment in
--   next year's session and leaves this year's enrolment active too. That is
--   deliberate: last year's row is the history that report cards, attendance
--   and the fee ledger hang on. But nothing in the system knew which of the two
--   active rows was "the" enrolment, so after promotion:
--     * the student profile found two rows where it expected one and showed
--       "Not enrolled", no fee plan and an Enrol button;
--     * strength, dashboards and the class fee report counted every promoted
--       student twice;
--     * parents saw each child twice in the portal;
--     * whole-school and class messages went to each family twice, and to last
--       year's class as well as this year's;
--     * "apply sponsorships" failed when both years had dues, and coaching,
--       library and shop charges landed on whichever enrolment the database
--       happened to read;
--     * last year's teachers kept access to the student;
--     * bus and hostel fees kept being charged to last year's ledger.
--
-- Why last year's row is NOT closed
--   Closing it (status away from 'active') fires the triggers that end the
--   student's bus seat and hostel bed, and empties every report that reads
--   last year's roster by status. One row per student per session is already
--   guaranteed by enrolment_student_id_session_id_key, so a "one active row
--   per student" index would forbid promotion itself.
--
-- The rule, in one place
--   A student's CURRENT enrolment is their active enrolment in the session that
--   is in force; failing that (a new admission for next year, or a student left
--   behind in a closed session) their active enrolment in the latest session.
--   Before the school switches session, that is this year's class. After the
--   switch, it is next year's.
-- ============================================================================

create or replace function app.fn_current_enrolment_id(p_student_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select e.id
    from public.enrolment e
    join public.academic_session s on s.id = e.session_id
   where e.student_id = p_student_id
     and e.status = 'active'
     and e.deleted_at is null
   order by s.is_current desc, s.starts_on desc, e.joined_on desc, e.created_at desc, e.id
   limit 1;
$$;

comment on function app.fn_current_enrolment_id(uuid) is
  'The one enrolment that says which class a student is in now: active, in the current session if there is one, else in the latest session. Use this instead of "status = active" whenever a student is looked up without naming a section or a session.';

revoke all on function app.fn_current_enrolment_id(uuid) from public, anon;
grant execute on function app.fn_current_enrolment_id(uuid) to authenticated, service_role;

-- The same rule as a filter the app can put on any enrolment query:
--   supabase.from('enrolment').select(...).eq('is_current', true)
-- (PostgREST treats a function of the table's row as a computed column.)
create or replace function public.is_current(public.enrolment)
returns boolean
language sql
stable
as $$
  select $1.status = 'active'::public.enrolment_status
     and $1.deleted_at is null
     and $1.id = app.fn_current_enrolment_id($1.student_id);
$$;

comment on function public.is_current(public.enrolment) is
  'Computed column: true for the student''s current enrolment (see app.fn_current_enrolment_id). Filter with is_current = true wherever a page or report means "students as they are placed now".';

revoke all on function public.is_current(public.enrolment) from public, anon;
grant execute on function public.is_current(public.enrolment) to authenticated, service_role;

-- The matching filter for section lists. A section belongs to one session, and
-- copying the structure forward leaves last year's sections switched on, so a
-- picker that asked only for "is_active" listed "Class 5 A" twice. Pages that
-- mean "the sections running now" filter with is_current = true:
--   supabase.from('class_section').select(...).eq('is_current', true)
create or replace function public.is_current(public.class_section)
returns boolean
language sql
stable
as $$
  select exists (select 1 from public.academic_session s where s.id = $1.session_id and s.is_current);
$$;

comment on function public.is_current(public.class_section) is
  'Computed column: true when the section belongs to the session in force.';

revoke all on function public.is_current(public.class_section) from public, anon;
grant execute on function public.is_current(public.class_section) to authenticated, service_role;

-- ----------------------------------------------------------------------------
-- Bus seats and hostel beds follow the student into the new session.
--
-- An allocation is tied to an enrolment, and its monthly fee is charged to that
-- enrolment's ledger. Left alone, a promoted student's bus and hostel fees keep
-- landing on last year's ledger. This moves every allocation that is still
-- running onto the student's current enrolment, when that enrolment is in the
-- session in force and at the same campus. It ends nothing and charges nothing.
-- Safe to run again: the second run finds nothing to move.
-- ----------------------------------------------------------------------------
create or replace function app.fn_carry_allocations_forward(p_tenant_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_moved integer := 0;
  v_n     integer;
  v_today date := app.fn_karachi_today();
begin
  update public.transport_allocation a
     set enrolment_id = n.id
    from public.enrolment n
    join public.academic_session s on s.id = n.session_id and s.is_current
   where a.tenant_id = p_tenant_id
     and (a.ends_on is null or a.ends_on >= v_today)
     and n.id = app.fn_current_enrolment_id(a.student_id)
     and n.id <> a.enrolment_id
     and n.tenant_id = a.tenant_id
     and n.campus_id = a.campus_id;
  get diagnostics v_n = row_count;
  v_moved := v_moved + v_n;

  update public.hostel_allocation a
     set enrolment_id = n.id
    from public.enrolment n
    join public.academic_session s on s.id = n.session_id and s.is_current
   where a.tenant_id = p_tenant_id
     and (a.ends_on is null or a.ends_on >= v_today)
     and n.id = app.fn_current_enrolment_id(a.student_id)
     and n.id <> a.enrolment_id
     and n.tenant_id = a.tenant_id
     and n.campus_id = a.campus_id;
  get diagnostics v_n = row_count;
  v_moved := v_moved + v_n;

  return v_moved;
end;
$$;

revoke all on function app.fn_carry_allocations_forward(uuid) from public, anon, authenticated;

-- Switching the school to a new session is the moment "current" changes for
-- every promoted student, so it is also the moment allocations move.
create or replace function public.set_current_session(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id uuid := app.auth_tenant_id();
  v_campus_id uuid;
begin
  if v_tenant_id is null or app.auth_role() not in ('owner', 'principal', 'super_admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select campus_id into v_campus_id
    from public.academic_session
   where id = p_session_id and tenant_id = v_tenant_id;
  if v_campus_id is null then
    raise exception 'SESSION_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- Partial unique indexes (academic_session_current_per_campus_uniq /
  -- _tenant_wide_uniq, from the foundation migration) make this atomic:
  -- if a concurrent request races to make a DIFFERENT session current for
  -- the same campus, one of the two INSERTs/UPDATEs below will violate the
  -- index and abort — never two rows left is_current in the same campus.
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

-- ----------------------------------------------------------------------------
-- Every routine below found a student's enrolment with "status = 'active'"
-- alone. Each is re-created exactly as it stood, with only that lookup changed
-- to the current-enrolment rule.
-- ----------------------------------------------------------------------------

-- Hostel bed: the bed goes on the student's current enrolment at the bed's campus.
CREATE OR REPLACE FUNCTION app.fn_hostel_allocate(p_student_id uuid, p_bed_id uuid, p_from date, p_to date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_bed    public.hostel_bed%rowtype;
  v_room   public.hostel_room%rowtype;
  v_enrol  public.enrolment%rowtype;
  v_id     uuid;
  v_con    text;
begin
  select * into v_bed from public.hostel_bed where id = p_bed_id and tenant_id = app.auth_tenant_id() for update;
  if not found then
    raise exception 'BED_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform app.fn_hostel_assert_staff(v_bed.campus_id);
  select * into v_room from public.hostel_room where id = v_bed.room_id;
  if v_bed.status = 'retired' then
    raise exception 'BED_RETIRED' using errcode = '22023';
  end if;
  if v_room.status = 'out_of_service' then
    raise exception 'ROOM_OUT_OF_SERVICE' using errcode = '22023';
  end if;
  select * into v_enrol from public.enrolment
   where id = app.fn_current_enrolment_id(p_student_id) and tenant_id = v_bed.tenant_id and campus_id = v_bed.campus_id;
  if not found then
    raise exception 'NO_ACTIVE_ENROLMENT' using errcode = 'P0002';
  end if;
  perform public.assert_bed_gender(p_student_id, p_bed_id);
  insert into public.hostel_allocation (tenant_id, campus_id, student_id, enrolment_id, bed_id, starts_on, ends_on, allocated_by)
  values (v_bed.tenant_id, v_bed.campus_id, p_student_id, v_enrol.id, p_bed_id, p_from, p_to, (select auth.uid()))
  returning id into v_id;
  perform app.fn_hostel_refresh_bed(p_bed_id);
  return v_id;
exception when exclusion_violation then
  get stacked diagnostics v_con = constraint_name;
  if v_con = 'ex_student_one_bed' then
    raise exception 'STUDENT_ALREADY_HOUSED' using errcode = '23P01';
  end if;
  raise exception 'BED_TAKEN' using errcode = '23P01';
end;
$function$;

-- Bus seat: the seat goes on the student's current enrolment.
CREATE OR REPLACE FUNCTION app.fn_transport_allocate(p_student_id uuid, p_pickup_stop uuid, p_drop_stop uuid, p_from date, p_ignore_student_seat boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_enrol   public.enrolment%rowtype;
  v_pick    public.transport_stop%rowtype;
  v_drop    public.transport_stop%rowtype;
  v_route   public.transport_route%rowtype;
  v_seats   int;
  v_taken   int;
  v_id      uuid;
begin
  select * into v_enrol from public.enrolment
   where id = app.fn_current_enrolment_id(p_student_id) and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'NO_ACTIVE_ENROLMENT' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('owner', 'super_admin') and not (v_enrol.campus_id = any (app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_pick from public.transport_stop where id = p_pickup_stop and tenant_id = v_enrol.tenant_id and campus_id = v_enrol.campus_id;
  select * into v_drop from public.transport_stop where id = coalesce(p_drop_stop, p_pickup_stop) and tenant_id = v_enrol.tenant_id and campus_id = v_enrol.campus_id;
  if v_pick.id is null or v_drop.id is null then
    raise exception 'STOP_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_pick.route_id <> v_drop.route_id then
    raise exception 'STOPS_ON_DIFFERENT_ROUTES' using errcode = '22023';
  end if;
  if v_pick.fare_slab_id is null then
    raise exception 'STOP_HAS_NO_FARE' using errcode = '22023';
  end if;
  select * into v_route from public.transport_route where id = v_pick.route_id for update;
  if not v_route.active then
    raise exception 'ROUTE_INACTIVE' using errcode = '22023';
  end if;
  select v.seat_capacity into v_seats
    from public.transport_trip_assignment ta
    join public.transport_vehicle v on v.id = ta.vehicle_id
   where ta.route_id = v_route.id and ta.effective_from <= p_from and (ta.effective_to is null or ta.effective_to >= p_from)
   limit 1;
  if v_seats is null then
    raise exception 'ROUTE_NO_VEHICLE' using errcode = '22023';
  end if;
  select count(*) into v_taken from public.transport_allocation a
   where a.route_id = v_route.id and a.starts_on <= p_from and (a.ends_on is null or a.ends_on >= p_from)
     and not (p_ignore_student_seat and a.student_id = p_student_id);
  if v_taken >= v_seats then
    raise exception 'ROUTE_FULL (%/%)', v_taken, v_seats using errcode = '53400';
  end if;
  insert into public.transport_allocation (tenant_id, campus_id, student_id, enrolment_id, route_id, pickup_stop_id, drop_stop_id, fare_slab_id, starts_on, allocated_by)
  values (v_enrol.tenant_id, v_enrol.campus_id, p_student_id, v_enrol.id, v_route.id, v_pick.id, v_drop.id, v_pick.fare_slab_id, p_from, (select auth.uid()))
  returning id into v_id;
  delete from public.transport_waitlist where route_id = v_route.id and student_id = p_student_id;
  if date_trunc('month', p_from) <= date_trunc('month', app.fn_karachi_today()) then
    perform app.fn_transport_post_allocation(v_id, p_from);
  end if;
  return v_id;
exception when exclusion_violation then
  raise exception 'ALLOCATION_OVERLAP' using errcode = '23P01';
end;
$function$;

-- Library borrowing limits use the class the student is in now.
CREATE OR REPLACE FUNCTION app.fn_library_borrower_t(p_tenant uuid, p_borrower_id uuid)
 RETURNS TABLE(borrower_role text, campus_id uuid, class_ordinal smallint, display_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_s public.student%rowtype;
  v_u public.app_user%rowtype;
begin
  if app.auth_tenant_id() is not null and p_tenant is distinct from app.auth_tenant_id() then
    return;
  end if;
  select * into v_s from public.student where id = p_borrower_id and tenant_id = p_tenant;
  if found then
    return query
      select 'student'::text, v_s.campus_id,
             (select cl.ordinal from public.enrolment e join public.class_level cl on cl.id = e.class_level_id
               where e.id = app.fn_current_enrolment_id(v_s.id)),
             v_s.name_en;
    return;
  end if;
  select * into v_u from public.app_user where user_id = p_borrower_id and tenant_id = p_tenant and status = 'active';
  if found then
    return query
      select case when v_u.app_role in ('class_teacher', 'subject_teacher', 'head_of_department') then 'teacher' else 'staff' end,
             (select uc.campus_id from public.user_campus uc where uc.user_id = v_u.user_id and uc.is_active order by uc.campus_id limit 1),
             null::smallint, v_u.full_name;
  end if;
end;
$function$;

-- A family sees content for the class each child is in now, not last year's as well.
CREATE OR REPLACE FUNCTION app.fn_my_class_level_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(array_agg(distinct e.class_level_id), '{}'::uuid[])
    from public.enrolment e
   where e.status = 'active' and e.deleted_at is null
     and (e.student_id = public.my_student_id() or e.student_id = any (app.auth_guardian_student_ids()))
     and e.id = app.fn_current_enrolment_id(e.student_id);
$function$;

-- A teacher's access to a student follows the student's current class; last year's teacher loses it once the session changes.
CREATE OR REPLACE FUNCTION app.fn_teaches_student(p_student_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
      from public.enrolment e
     where e.id = app.fn_current_enrolment_id(p_student_id)
       and (exists (select 1 from public.section_class_teacher c
                     where c.section_id = e.section_id and c.staff_id = (select auth.uid()) and c.validity @> app.fn_karachi_today())
            or exists (select 1 from public.section_subject_teacher t
                        where t.section_id = e.section_id and t.staff_id = (select auth.uid()) and t.validity @> app.fn_karachi_today())));
$function$;

-- Sponsorship pays this year's dues once; two active enrolments used to make it try twice and fail.
CREATE OR REPLACE FUNCTION public.apply_sponsorships(p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_paid  int := 0;
  v_total bigint := 0;
  v_amt   bigint;
  v_pay   uuid;
  r record;
begin
  perform app.fn_assert_donor_writer();
  for r in
    select s.id, s.monthly_paisa, d.name as donor, e.id as enrolment_id,
           (select coalesce(sum(c.net_paisa), 0) - coalesce(sum((select coalesce(sum(a.amount_paisa), 0) from public.fee_payment_allocation a where a.challan_id = c.id)), 0)
              from public.fee_challan c where c.enrolment_id = e.id and c.status in ('unpaid', 'part_paid') and c.deleted_at is null) as owed
      from public.sponsorship s
      join public.donor d on d.id = s.donor_id
      join public.enrolment e on e.id = app.fn_current_enrolment_id(s.student_id)
     where s.tenant_id = app.auth_tenant_id() and s.is_active
       and not exists (select 1 from public.sponsorship_payment p where p.sponsorship_id = s.id and p.month = v_month)
  loop
    v_amt := least(r.monthly_paisa, r.owed);
    if v_amt <= 0 then
      continue;
    end if;
    v_pay := public.record_payment(r.enrolment_id, v_amt, 'bank_challan', left('Sponsored by ' || r.donor, 100));
    insert into public.sponsorship_payment (sponsorship_id, month, tenant_id, fee_payment_id, amount_paisa)
    values (r.id, v_month, app.auth_tenant_id(), v_pay, v_amt);
    v_paid := v_paid + 1;
    v_total := v_total + v_amt;
  end loop;
  return jsonb_build_object('paid', v_paid, 'total_paisa', v_total);
end;
$function$;

-- One row per child.
CREATE OR REPLACE FUNCTION public.my_children_syllabus_visibility()
 RETURNS TABLE(student_id uuid, enabled boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select e.student_id, app.fn_campus_flag(e.campus_id, 'parent_syllabus_visibility')
    from public.enrolment e
   where e.student_id = any (app.auth_guardian_student_ids()) and e.id = app.fn_current_enrolment_id(e.student_id);
$function$;

-- Coaching fees are charged to this year's ledger, not whichever enrolment the database happened to read first.
CREATE OR REPLACE FUNCTION public.post_coaching_charges(p_month date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid := app.auth_tenant_id();
  v_ms     date := date_trunc('month', p_month)::date;
  v_me     date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_head   uuid;
  v_n      int;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'accountant') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  v_head := app.fn_coaching_fee_head(v_tenant);
  insert into public.fee_ledger (tenant_id, campus_id, enrolment_id, session_id, entry_type, fee_head_id, amount_paisa, direction, value_date, source_type, source_id, created_by)
  select v_tenant, e.campus_id, e.id, e.session_id, 'charge', v_head, b.monthly_fee_paisa, 'debit', v_ms, 'coaching_fee', ce.id,
         (select au.user_id from public.app_user au where au.user_id = (select auth.uid()))
    from public.coaching_enrolment ce
    join public.coaching_batch b on b.id = ce.batch_id
    join public.enrolment e on e.id = app.fn_current_enrolment_id(ce.student_id)
   where ce.tenant_id = v_tenant
     and (app.auth_role() in ('super_admin', 'owner') or ce.campus_id = any (app.auth_campus_ids()))
     and b.monthly_fee_paisa > 0
     and ce.starts_on <= v_me and coalesce(ce.ends_on, v_me) >= v_ms
  on conflict (source_id, value_date) where source_type = 'coaching_fee' do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end;
$function$;

-- A lost library book is charged to this year's ledger.
CREATE OR REPLACE FUNCTION public.write_off_copy(p_copy_id uuid, p_basis text DEFAULT 'multiple'::text, p_multiplier numeric DEFAULT NULL::numeric, p_market_value bigint DEFAULT NULL::bigint, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant   uuid := app.auth_tenant_id();
  v_actor    uuid := (select auth.uid());
  v_copy     public.library_copy%rowtype;
  v_loan     public.library_loan%rowtype;
  v_basis    public.library_write_off_basis;
  v_mult     numeric := 1;
  v_base     bigint := 0;
  v_fine     bigint := 0;
  v_id       uuid := gen_random_uuid();
  v_head     uuid;
  v_enrol    public.enrolment%rowtype;
  v_ledger   uuid;
  v_note     text;
  v_title    text;
begin
  if v_tenant is null then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;
  if app.auth_role() not in ('librarian', 'principal', 'owner', 'super_admin') then
    insert into public.audit_log (tenant_id, actor_user_id, actor_role, action, table_name, row_id, after)
    values (v_tenant, v_actor, nullif(app.auth_role(), 'none')::public.app_role, 'insert', 'library_write_off:denied', p_copy_id,
            jsonb_build_object('attempt', 'write_off_copy', 'copy_id', p_copy_id, 'basis', p_basis, 'denied', true));
    return jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  end if;
  if p_basis not in ('purchase_cost', 'market', 'multiple') then
    raise exception 'BASIS_INVALID' using errcode = '22023';
  end if;
  v_basis := p_basis::public.library_write_off_basis;

  select * into v_copy from public.library_copy where id = p_copy_id and tenant_id = v_tenant for update;
  if not found then
    raise exception 'COPY_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not app.fn_library_campus_ok(v_copy.campus_id) then
    raise exception 'CAMPUS_NOT_ALLOWED' using errcode = '42501';
  end if;
  if v_copy.status = 'written_off' then
    raise exception 'WRITE_OFF_EXISTS' using errcode = '23505';
  end if;

  select * into v_loan from public.library_loan where copy_id = v_copy.id and returned_at is null for update;

  -- replacement cost
  if v_basis = 'market' then
    if p_market_value is null or p_market_value <= 0 then
      raise exception 'MARKET_VALUE_REQUIRED' using errcode = '22023';
    end if;
    v_base := p_market_value;
  else
    if v_copy.purchase_cost is null then
      raise exception 'PURCHASE_COST_MISSING' using errcode = '22023';
    end if;
    if v_basis = 'multiple' then
      v_mult := coalesce(p_multiplier, (select (s.value #>> '{}')::numeric from public.tenant_setting s where s.tenant_id = v_tenant and s.key = 'library.replacement_multiplier'), 1.5);
      if v_mult <= 0 then
        raise exception 'BASIS_INVALID' using errcode = '22023';
      end if;
    end if;
    v_base := round(v_copy.purchase_cost * v_mult)::bigint;
  end if;

  if v_loan.id is null then
    -- lost from the shelf: nobody to bill
    v_base := 0;
    v_note := 'No open loan: written off at no charge.';
  else
    perform app.fn_library_accrue_loan(v_loan.id, app.fn_karachi_today());
    select coalesce(sum(f.amount), 0)::bigint into v_fine from public.library_fine f where f.loan_id = v_loan.id and f.status = 'outstanding';
  end if;

  insert into public.library_write_off (id, tenant_id, campus_id, copy_id, loan_id, borrower_id, declared_by, basis, multiplier, base_amount, fine_component, charge_amount, reason, recovery_note)
  values (v_id, v_tenant, v_copy.campus_id, v_copy.id, v_loan.id, v_loan.borrower_id, v_actor, v_basis, v_mult, v_base, v_fine, v_base + v_fine, nullif(btrim(p_reason), ''), v_note);

  if v_loan.id is not null then
    update public.library_fine set status = 'settled', settled_by = v_actor, settled_at = clock_timestamp(), write_off_id = v_id
     where loan_id = v_loan.id and status = 'outstanding';
    update public.library_loan set returned_at = clock_timestamp(), return_condition = 'lost', received_by = v_actor where id = v_loan.id;

    if v_loan.borrower_role = 'student' and v_base + v_fine > 0 then
      select * into v_enrol from public.enrolment e where e.id = app.fn_current_enrolment_id(v_loan.borrower_id) and e.tenant_id = v_tenant;
      if not found then
        raise exception 'NO_FEE_LEDGER' using errcode = 'P0002';
      end if;
      insert into public.fee_head (tenant_id, code, name_en, name_ur, is_refundable, default_frequency, created_by)
      values (v_tenant, 'LIB_RECOVERY', 'Library Recovery', 'لائبریری ریکوری', false, 'one_time', v_actor)
      on conflict (tenant_id, lower(code)) do nothing;
      select id into v_head from public.fee_head where tenant_id = v_tenant and lower(code) = 'lib_recovery';
      insert into public.fee_ledger (tenant_id, campus_id, enrolment_id, session_id, entry_type, fee_head_id, amount_paisa, direction, value_date, source_type, source_id, reason, created_by)
      values (v_tenant, v_enrol.campus_id, v_enrol.id, v_enrol.session_id, 'charge', v_head, v_base + v_fine, 'debit', app.fn_karachi_today(), 'library_write_off', v_id,
              coalesce(nullif(btrim(p_reason), ''), 'Lost library book written off'), v_actor)
      returning id into v_ledger;
      update public.library_write_off set fee_ledger_id = v_ledger where id = v_id;
    elsif v_loan.borrower_role <> 'student' then
      update public.library_write_off set recovery_note = 'Staff borrower: recover PKR ' || to_char((v_base + v_fine) / 100.0, 'FM999,999,990') || ' outside the student fee ledger.' where id = v_id;
    end if;
  end if;

  update public.library_copy set status = 'written_off' where id = v_copy.id;

  if v_loan.id is not null then
    select t.title into v_title from public.library_title t where t.id = v_copy.title_id;
    perform app.fn_library_notify(v_tenant, v_copy.campus_id, v_loan.borrower_id, 'library_write_off', 'Lost library book',
                                  v_title || ' has been written off as lost. A recovery charge of PKR ' || to_char((v_base + v_fine) / 100.0, 'FM999,999,990') || ' has been added to the fee account.',
                                  'library_writeoff:' || v_id);
  end if;

  return jsonb_build_object('ok', true, 'write_off_id', v_id, 'charge_amount', v_base + v_fine, 'replacement_amount', v_base, 'fine_component', v_fine, 'fee_ledger_id', v_ledger);
end;
$function$;

-- Students per class are counted once.
CREATE OR REPLACE FUNCTION public.fee_class_report(p_from date, p_to date)
 RETURNS TABLE(class_level_id uuid, class_name text, ordinal integer, students bigint, billed_paisa bigint, concession_paisa bigint, collected_paisa bigint, written_off_paisa bigint, balance_paisa bigint, due_0_30_paisa bigint, due_31_60_paisa bigint, due_61_90_paisa bigint, due_90_plus_paisa bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with lg as (
    select e.class_level_id,
           sum(l.amount_paisa) filter (where l.value_date between p_from and p_to and l.direction = 'debit' and l.entry_type in ('charge', 'late_fee')) as billed,
           sum(l.amount_paisa) filter (where l.value_date between p_from and p_to and l.direction = 'credit' and l.entry_type = 'concession') as concession,
           sum(case when l.entry_type = 'payment' and l.direction = 'credit' then l.amount_paisa
                    when l.entry_type = 'refund' and l.direction = 'debit' and l.source_type is distinct from 'security_deposit' then -l.amount_paisa end)
             filter (where l.value_date between p_from and p_to) as collected,
           sum(l.amount_paisa) filter (where l.value_date between p_from and p_to and l.direction = 'credit' and l.entry_type = 'write_off') as written_off,
           sum(case when l.direction = 'debit' then l.amount_paisa else -l.amount_paisa end) filter (where l.value_date <= p_to) as balance
      from public.fee_ledger l
      join public.enrolment e on e.id = l.enrolment_id
     group by e.class_level_id
  ),
  open_challan as (
    select e.class_level_id, (p_to - c.due_date) as age,
           greatest(c.net_paisa - coalesce((select sum(a.amount_paisa) from public.fee_payment_allocation a where a.challan_id = c.id), 0), 0) as remaining
      from public.fee_challan c
      join public.enrolment e on e.id = c.enrolment_id
     where c.deleted_at is null and c.status in ('unpaid', 'part_paid') and c.due_date <= p_to
  ),
  aging as (
    select class_level_id,
           sum(remaining) filter (where age <= 30) as d0,
           sum(remaining) filter (where age between 31 and 60) as d31,
           sum(remaining) filter (where age between 61 and 90) as d61,
           sum(remaining) filter (where age > 90) as d90
      from open_challan group by class_level_id
  ),
  kids as (
    select e.class_level_id, count(*) as n from public.enrolment e
     where e.status = 'active' and e.deleted_at is null and e.id = app.fn_current_enrolment_id(e.student_id)
     group by e.class_level_id
  )
  select cl.id, cl.name_en, cl.ordinal, coalesce(k.n, 0),
         coalesce(lg.billed, 0), coalesce(lg.concession, 0), coalesce(lg.collected, 0), coalesce(lg.written_off, 0), coalesce(lg.balance, 0),
         coalesce(a.d0, 0), coalesce(a.d31, 0), coalesce(a.d61, 0), coalesce(a.d90, 0)
    from public.class_level cl
    left join lg on lg.class_level_id = cl.id
    left join aging a on a.class_level_id = cl.id
    left join kids k on k.class_level_id = cl.id
   where cl.tenant_id = app.auth_tenant_id()
     and (k.n is not null or lg.class_level_id is not null)
   order by cl.ordinal;
$function$;

-- Class and whole-school message lists reach each family once, for the class the child is in now.
CREATE OR REPLACE FUNCTION public.resolve_segment(p_segment_id uuid, p_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(student_id uuid, enrolment_id uuid, guardian_id uuid, student_name text, gr_number text, guardian_name text, guardian_phone text, dues_pkr numeric, attendance_status text, meta jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_segment record;
  v_min_dues_paisa bigint;
  v_exclude_hardship boolean;
  v_campus_cutoff time;
  v_cutoff_time time;
  v_enforce_cutoff boolean;
  v_check_time time := clock_timestamp()::time;
  v_circ_id uuid;
begin
  perform app.fn_comm_assert_tenant((select s.tenant_id from public.message_segment s where s.id = p_segment_id));
  select id, tenant_id, campus_id, name, segment_type, definition
  into v_segment
  from public.message_segment
  where id = p_segment_id and is_active = true;

  if not found then
    raise exception 'Segment not found or inactive: %', p_segment_id using errcode = 'P0002';
  end if;

  -- ─── Segment Type: Fee Defaulters (AC 1) ──────────────────────────────────
  if v_segment.segment_type = 'defaulters' then
    v_min_dues_paisa := (coalesce((v_segment.definition->>'min_dues_pkr')::numeric, 5000) * 100)::bigint;
    v_exclude_hardship := coalesce((v_segment.definition->>'exclude_hardship')::boolean, true);

    return query
    select
      s.id as student_id,
      e.id as enrolment_id,
      g.id as guardian_id,
      s.name_en as student_name,
      s.gr_number as gr_number,
      coalesce(g.name_en, 'Parent of ' || s.name_en) as guardian_name,
      coalesce(g.phone_e164, g.alt_phone) as guardian_phone,
      round(o.outstanding_paisa / 100.0, 2) as dues_pkr,
      null::text as attendance_status,
      jsonb_build_object(
        'outstanding_paisa', o.outstanding_paisa,
        'min_dues_pkr', round(v_min_dues_paisa / 100.0, 2),
        'enrolment_roll_no', e.roll_no,
        'has_hardship_waiver', false
      ) as meta
    from public.v_student_outstanding o
    join public.enrolment e on e.id = o.enrolment_id
    join public.student s on s.id = o.student_id
    left join lateral (
      select sg.guardian_id
      from public.student_guardian sg
      where sg.student_id = s.id
      order by sg.is_primary desc, sg.receives_billing desc, sg.priority asc
      limit 1
    ) primary_sg on true
    left join public.guardian g on g.id = primary_sg.guardian_id
    where o.tenant_id = v_segment.tenant_id
      and (v_segment.campus_id is null or o.campus_id = v_segment.campus_id)
      and e.status = 'active'
      and s.status = 'active'
      and o.outstanding_paisa >= v_min_dues_paisa
      and (
        not v_exclude_hardship
        or not exists (
          select 1
          from public.concession_award ca
          left join public.concession_scheme cs on cs.id = ca.scheme_id
          where ca.enrolment_id = e.id
            and ca.status = 'approved'
            and (ca.effective_to is null or ca.effective_to >= p_as_of)
            and (ca.effective_from is null or ca.effective_from <= p_as_of)
            and (
              cs.category = 'hardship'
              or cs.code ilike '%hardship%'
              or cs.name_en ilike '%hardship%'
              or ca.rejection_reason ilike '%hardship%'
            )
        )
      )
      and coalesce(g.phone_e164, g.alt_phone) is not null;

  -- ─── Segment Type: Absent Today with Attendance Lock Cutoff (AC 2) ────────
  elsif v_segment.segment_type = 'absent_today' then
    select attendance_lock_cutoff into v_campus_cutoff
    from public.campus
    where id = v_segment.campus_id;

    v_cutoff_time := coalesce(
      (v_segment.definition->>'cutoff_time')::time,
      v_campus_cutoff,
      '11:00:00'::time
    );

    v_enforce_cutoff := coalesce((v_segment.definition->>'enforce_cutoff')::boolean, true);

    -- If cutoff is enforced and current time is prior to cutoff on today's date,
    -- guard against premature dispatches while teachers are still correcting registers.
    if v_enforce_cutoff and p_as_of = current_date and v_check_time < v_cutoff_time then
      -- Cutoff not reached yet: return empty to prevent sending unconfirmed absentee alerts
      return;
    end if;

    return query
    select
      s.id as student_id,
      e.id as enrolment_id,
      g.id as guardian_id,
      s.name_en as student_name,
      s.gr_number as gr_number,
      coalesce(g.name_en, 'Parent of ' || s.name_en) as guardian_name,
      coalesce(g.phone_e164, g.alt_phone) as guardian_phone,
      0::numeric as dues_pkr,
      ad.status::text as attendance_status,
      jsonb_build_object(
        'attendance_date', ad.attendance_date,
        'marked_at', ad.marked_at,
        'corrected', ad.corrected,
        'attendance_status', ad.status,
        'cutoff_time', v_cutoff_time
      ) as meta
    from public.attendance_day ad
    join public.enrolment e on e.id = ad.enrolment_id
    join public.student s on s.id = e.student_id
    left join lateral (
      select sg.guardian_id
      from public.student_guardian sg
      where sg.student_id = s.id
      order by sg.is_primary desc, sg.receives_academic desc, sg.priority asc
      limit 1
    ) primary_sg on true
    left join public.guardian g on g.id = primary_sg.guardian_id
    where ad.tenant_id = v_segment.tenant_id
      and (v_segment.campus_id is null or ad.campus_id = v_segment.campus_id)
      and ad.attendance_date = p_as_of
      and ad.status = 'absent'
      and e.status = 'active'
      and s.status = 'active'
      and coalesce(g.phone_e164, g.alt_phone) is not null;

  -- ─── Generic / Class Level Segment ────────────────────────────────────────
  -- ─── Segment Type: Circular Unread Export (FR-M13 AC 2) ───────────────────
  elsif v_segment.segment_type = 'custom_filter' and (v_segment.definition->>'filter_type') = 'circular_unread' then
    v_circ_id := (v_segment.definition->>'circular_id')::uuid;

    return query
    select distinct on (ug.guardian_id)
      s.id as student_id,
      e.id as enrolment_id,
      ug.guardian_id,
      s.name_en as student_name,
      s.gr_number as gr_number,
      ug.guardian_name,
      coalesce(ug.phone_e164, ug.alt_phone) as guardian_phone,
      0::numeric as dues_pkr,
      'unread'::text as attendance_status,
      jsonb_build_object('circular_id', v_circ_id, 'reason', 'unread_circular_follow_up') as meta
    from public.v_circular_unread_guardians ug
    join public.student_guardian sg on sg.guardian_id = ug.guardian_id and sg.to_date is null
    join public.student s on s.id = sg.student_id and s.status = 'active'
    join public.enrolment e on e.id = app.fn_current_enrolment_id(s.id)
    where ug.circular_id = v_circ_id
      and coalesce(ug.phone_e164, ug.alt_phone) is not null
    order by ug.guardian_id, sg.is_primary desc;

  -- ─── Generic / Class Level Segment ────────────────────────────────────────
  else
    return query
    select
      s.id as student_id,
      e.id as enrolment_id,
      g.id as guardian_id,
      s.name_en as student_name,
      s.gr_number as gr_number,
      coalesce(g.name_en, 'Parent of ' || s.name_en) as guardian_name,
      coalesce(g.phone_e164, g.alt_phone) as guardian_phone,
      0::numeric as dues_pkr,
      'enrolled'::text as attendance_status,
      jsonb_build_object('class_level_id', e.class_level_id, 'section_id', e.section_id) as meta
    from public.enrolment e
    join public.student s on s.id = e.student_id
    left join lateral (
      select sg.guardian_id
      from public.student_guardian sg
      where sg.student_id = s.id
      order by sg.is_primary desc, sg.priority asc
      limit 1
    ) primary_sg on true
    left join public.guardian g on g.id = primary_sg.guardian_id
    where e.tenant_id = v_segment.tenant_id
      and (v_segment.campus_id is null or e.campus_id = v_segment.campus_id)
      and e.status = 'active'
      and e.id = app.fn_current_enrolment_id(e.student_id)
      and s.status = 'active'
      and (
        v_segment.definition->>'class_level_id' is null
        or e.class_level_id = (v_segment.definition->>'class_level_id')::uuid
      )
      and (
        v_segment.definition->>'section_id' is null
        or e.section_id = (v_segment.definition->>'section_id')::uuid
      )
      and coalesce(g.phone_e164, g.alt_phone) is not null;
  end if;
end;
$function$;

-- Same rule for the single-student check.
CREATE OR REPLACE FUNCTION public.student_matches_segment(p_student_id uuid, p_segment_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_seg record;
  v_matches boolean := false;
begin
  select * into v_seg
  from public.message_segment
  where id = p_segment_id;

  if not found then
    return false;
  end if;

  if v_seg.segment_type = 'class_level' then
    select exists (
      select 1
      from public.enrolment e
      where e.id = app.fn_current_enrolment_id(p_student_id)
        and (v_seg.campus_id is null or e.campus_id = v_seg.campus_id)
        and (
          v_seg.definition->>'class_level_id' is null
          or e.class_level_id = (v_seg.definition->>'class_level_id')::uuid
        )
        and (
          v_seg.definition->>'section_id' is null
          or e.section_id = (v_seg.definition->>'section_id')::uuid
        )
    ) into v_matches;

  elsif v_seg.segment_type = 'defaulters' then
    select exists (
      select 1
      from public.enrolment e
      join public.student_dues_overview o on o.student_id = e.student_id
      where e.student_id = p_student_id
        and e.status = 'active'
        and (v_seg.campus_id is null or e.campus_id = v_seg.campus_id)
        and o.outstanding_paisa >= coalesce((v_seg.definition->>'min_dues_pkr')::numeric * 100, 500000)
    ) into v_matches;

  elsif v_seg.segment_type = 'absent_today' then
    select exists (
      select 1
      from public.attendance_day ad
      join public.enrolment e on e.id = ad.enrolment_id
      where e.student_id = p_student_id
        and ad.attendance_date = current_date
        and ad.status = 'absent'
        and (v_seg.campus_id is null or ad.campus_id = v_seg.campus_id)
    ) into v_matches;

  else
    -- Fallback: check if student was captured in snapshot or default true
    v_matches := true;
  end if;

  return v_matches;
end;
$function$;

-- The class shown beside a borrower is the current one.
CREATE OR REPLACE FUNCTION public.find_library_borrowers(p_query text)
 RETURNS TABLE(borrower_id uuid, borrower_role text, display_name text, detail text, open_loans integer, outstanding_paisa bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_q      text := btrim(coalesce(p_query, ''));
  v_tenant uuid := app.auth_tenant_id();
begin
  if not app.fn_library_staff() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if char_length(v_q) < 2 then
    return;
  end if;
  if exists (select 1 from public.student s where s.tenant_id = v_tenant and s.gr_number = v_q and s.status = 'active' and s.deleted_at is null) then
    return query
      select s.id, 'student'::text, s.name_en,
             'GR ' || s.gr_number || coalesce(' · ' || (select cl.name_en || ' ' || cs.name from public.enrolment e join public.class_level cl on cl.id = e.class_level_id join public.class_section cs on cs.id = e.section_id where e.id = app.fn_current_enrolment_id(s.id)), ''),
             (select count(*)::int from public.library_loan l where l.borrower_id = s.id and l.returned_at is null),
             app.fn_library_outstanding(s.id)
        from public.student s where s.tenant_id = v_tenant and s.gr_number = v_q and s.status = 'active' and s.deleted_at is null;
    return;
  end if;
  return query
    (select s.id, 'student'::text, s.name_en,
            'GR ' || s.gr_number || coalesce(' · ' || (select cl.name_en || ' ' || cs.name from public.enrolment e join public.class_level cl on cl.id = e.class_level_id join public.class_section cs on cs.id = e.section_id where e.id = app.fn_current_enrolment_id(s.id)), ''),
            (select count(*)::int from public.library_loan l where l.borrower_id = s.id and l.returned_at is null),
            app.fn_library_outstanding(s.id)
       from public.student s
      where s.tenant_id = v_tenant and s.status = 'active' and s.deleted_at is null and app.fn_library_campus_ok(s.campus_id) and (s.name_en ilike '%' || v_q || '%' or s.name_ur ilike '%' || v_q || '%')
      order by s.name_en limit 10)
    union all
    (select u.user_id, case when u.app_role in ('class_teacher', 'subject_teacher', 'head_of_department') then 'teacher' else 'staff' end, u.full_name,
            replace(u.app_role::text, '_', ' '),
            (select count(*)::int from public.library_loan l where l.borrower_id = u.user_id and l.returned_at is null),
            app.fn_library_outstanding(u.user_id)
       from public.app_user u
      where u.tenant_id = v_tenant and u.status = 'active' and u.app_role not in ('parent', 'student') and u.full_name ilike '%' || v_q || '%'
      order by u.full_name limit 10);
end;
$function$;

-- A shop sale put on the fee ledger goes on this year's ledger.
CREATE OR REPLACE FUNCTION public.create_sale(p_student_id uuid, p_lines jsonb, p_settlement text, p_store_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant   uuid := app.auth_tenant_id();
  v_stu      record;
  v_store    public.inv_store%rowtype;
  v_enrol    record;
  v_settle   public.inv_sale_settlement;
  v_fy       int;
  v_serial   text;
  v_sale_id  uuid;
  v_total    bigint := 0;
  v_line     jsonb;
  v_item     public.inv_item%rowtype;
  v_qty      numeric;
  v_price    bigint;
  v_pkg      boolean;
  v_remaining numeric;
  v_amount   bigint;
  v_resolved jsonb := '[]'::jsonb;
begin
  if app.auth_role() not in ('owner', 'super_admin', 'accountant', 'admissions_officer') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_settlement not in ('cash', 'fee_ledger') then
    raise exception 'SETTLEMENT_INVALID' using errcode = '22023';
  end if;
  v_settle := p_settlement::public.inv_sale_settlement;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'LINES_REQUIRED' using errcode = '23514';
  end if;

  select s.id, s.campus_id, s.gr_number, s.name_en, s.deleted_at into v_stu
    from public.student s where s.id = p_student_id and s.tenant_id = v_tenant;
  if not found or v_stu.deleted_at is not null then
    raise exception 'STUDENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('owner', 'super_admin') and not (v_stu.campus_id = any (app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if p_store_id is null then
    select * into v_store from public.inv_store where tenant_id = v_tenant and campus_id = v_stu.campus_id order by created_at limit 1;
  else
    select * into v_store from public.inv_store where id = p_store_id and tenant_id = v_tenant;
  end if;
  if not found then
    raise exception 'STORE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('owner', 'super_admin') and not (v_store.campus_id = any (app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select e.id, cl.name_en || ' ' || sec.name as class_name into v_enrol
    from public.enrolment e
    join public.class_level cl on cl.id = e.class_level_id
    join public.class_section sec on sec.id = e.section_id
   where e.id = app.fn_current_enrolment_id(p_student_id);
  if v_settle = 'fee_ledger' and v_enrol.id is null then
    raise exception 'NO_ACTIVE_ENROLMENT' using errcode = '55000';
  end if;

  -- Pass 1: resolve every line (item, price, package rules) and total the receipt.
  for v_line in select * from jsonb_array_elements(p_lines) loop
    select * into v_item from public.inv_item
     where id = (v_line ->> 'item_id')::uuid and tenant_id = v_tenant and active;
    if not found then
      raise exception 'ITEM_NOT_FOUND' using errcode = 'P0002';
    end if;
    v_qty := (v_line ->> 'qty')::numeric;
    if v_qty is null or v_qty <= 0 then
      raise exception 'QTY_MUST_BE_POSITIVE' using errcode = '23514';
    end if;
    v_pkg := coalesce((v_line ->> 'from_package')::boolean, false);
    v_remaining := app.fn_package_remaining(p_student_id, v_item.id)
                   - coalesce((select sum((r ->> 'qty')::numeric) from jsonb_array_elements(v_resolved) r
                                where (r ->> 'item_id')::uuid = v_item.id and (r ->> 'from_package')::boolean), 0);

    if v_pkg then
      if v_remaining < v_qty then
        raise exception 'PACKAGE_ENTITLEMENT_EXCEEDED' using errcode = '23514', detail = format('item=%s remaining=%s requested=%s', v_item.item_code, v_remaining, v_qty);
      end if;
      v_price := 0;
    else
      if v_remaining > 0 then
        raise exception 'ALREADY_COVERED_BY_PACKAGE' using errcode = '23514',
          detail = format('item=%s remaining=%s', v_item.item_code, v_remaining),
          hint = 'The admission package already covers this item; issue it from the package instead of selling it again.';
      end if;
      v_price := coalesce((v_line ->> 'unit_price')::bigint, v_item.sale_price);
      if v_price < 0 then
        raise exception 'PRICE_MUST_BE_NONNEGATIVE' using errcode = '23514';
      end if;
    end if;
    v_amount := round(v_price * v_qty)::bigint;
    v_resolved := v_resolved || jsonb_build_object('item_id', v_item.id, 'qty', v_qty, 'unit_price', v_price, 'amount', v_amount, 'from_package', v_pkg);
    v_total := v_total + v_amount;
  end loop;

  -- Pass 2: the receipt (gapless serial), its lines and the stock movements, all in this transaction.
  v_fy := app.fn_financial_year(app.fn_karachi_today());
  v_serial := app.fn_next_inv_serial(v_tenant, v_store.campus_id, v_fy, 'UNI');

  insert into public.inv_sale (tenant_id, campus_id, store_id, doc_type, serial, financial_year, student_id, enrolment_id, student_gr, student_name,
                               class_name, sold_by, settlement, total)
  values (v_tenant, v_store.campus_id, v_store.id, 'sale', v_serial, v_fy, p_student_id, v_enrol.id, v_stu.gr_number, v_stu.name_en,
          v_enrol.class_name, (select auth.uid()), v_settle, v_total)
  returning id into v_sale_id;

  for v_line in select * from jsonb_array_elements(v_resolved) loop
    insert into public.inv_sale_line (tenant_id, sale_id, item_id, qty, unit_price, amount, from_package)
    values (v_tenant, v_sale_id, (v_line ->> 'item_id')::uuid, (v_line ->> 'qty')::numeric, (v_line ->> 'unit_price')::bigint,
            (v_line ->> 'amount')::bigint, (v_line ->> 'from_package')::boolean);
    perform app.fn_post_stock_movement(v_store.id, (v_line ->> 'item_id')::uuid,
                                       case when (v_line ->> 'from_package')::boolean then 'issue' else 'sale' end::public.inv_movement_type,
                                       -(v_line ->> 'qty')::numeric, null, null, 'inv_sale', v_sale_id);
  end loop;

  if v_settle = 'fee_ledger' and v_total > 0 then
    insert into public.fee_ledger (tenant_id, campus_id, enrolment_id, session_id, entry_type, fee_head_id, amount_paisa, direction,
                                   value_date, source_type, source_id, created_by)
    select v_tenant, e.campus_id, e.id, e.session_id, 'charge', app.fn_uniform_books_head(v_tenant), v_total, 'debit',
           app.fn_karachi_today(), 'inv_sale', v_sale_id, (select auth.uid())
      from public.enrolment e where e.id = v_enrol.id;
  end if;

  return public.get_sale_receipt(v_sale_id);
end;
$function$;

-- The family fee counter lists each child's current class, plus an earlier year only while it still has a balance.
CREATE OR REPLACE FUNCTION public.family_fee_lookup(p_query text)
 RETURNS TABLE(family_group_id uuid, family_no integer, guardian_name text, guardian_phone text, student_id uuid, student_name text, gr_number text, class_name text, enrolment_id uuid, balance_paisa bigint, oldest_due_date date)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id uuid := app.auth_tenant_id();
  v_q         text := btrim(coalesce(p_query, ''));
  v_family    uuid;
  v_cnic      text;
begin
  if v_tenant_id is null or app.auth_role() not in ('super_admin', 'owner', 'principal', 'accountant', 'admissions_officer', 'receptionist') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_q = '' then
    return;
  end if;
  if length(app.digits(v_q)) = 13 then
    v_cnic := app.fn_normalize_pk_id(v_q);
  end if;

  select f.id into v_family
    from public.family_group f
   where f.tenant_id = v_tenant_id
     and (
       (v_q ~ '^[0-9]{1,9}$' and f.family_no = v_q::int)
       or f.father_cnic = v_cnic
       or exists (select 1 from public.student s where s.family_group_id = f.id and s.tenant_id = v_tenant_id and upper(s.gr_number) = upper(v_q))
       or exists (select 1 from public.student s
                    join public.student_guardian sg on sg.student_id = s.id and sg.to_date is null
                    join public.guardian g on g.id = sg.guardian_id
                   where s.family_group_id = f.id
                     and (g.cnic = v_cnic
                          or (length(app.digits(v_q)) >= 10 and right(app.digits(g.phone_e164), 10) = right(app.digits(v_q), 10))))
     )
   order by (v_q ~ '^[0-9]{1,9}$' and f.family_no = v_q::int) desc
   limit 1;

  if v_family is null then
    return;
  end if;

  return query
  select f.id, f.family_no,
         coalesce(pg.name_en, fg.name_en),
         coalesce(pg.phone_e164, fg.phone_e164),
         s.id, s.name_en, s.gr_number,
         trim(coalesce(cl.name_en, '') || ' ' || coalesce(cs.name, '')),
         e.id,
         app.fn_enrolment_ledger_balance(e.id),
         (select min(c.due_date) from public.fee_challan c
           where c.enrolment_id = e.id and c.deleted_at is null and c.status in ('unpaid', 'part_paid'))
    from public.family_group f
    join public.student s on s.family_group_id = f.id and s.status = 'active'
    join public.enrolment e on e.student_id = s.id and e.status = 'active'
     and (e.id = app.fn_current_enrolment_id(s.id) or app.fn_enrolment_ledger_balance(e.id) <> 0)
    left join public.class_level cl on cl.id = e.class_level_id
    left join public.class_section cs on cs.id = e.section_id
    left join public.guardian pg on pg.id = f.primary_guardian_id
    left join lateral (
      select g.name_en, g.phone_e164
        from public.student_guardian sg join public.guardian g on g.id = sg.guardian_id
       where sg.student_id = s.id and sg.to_date is null
       order by sg.is_primary desc limit 1
    ) fg on true
   where f.id = v_family
     and (app.auth_role() in ('super_admin', 'owner') or e.campus_id = any(app.auth_campus_ids()))
   order by 11 nulls last, s.name_en;
end;
$function$;

-- Promotion: if the new session is already the current one, bus seats and hostel beds follow the student at once.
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
        v_held := v_held + 1;
    end;

    v_batch_processed := v_batch_processed + 1;
  end loop;

  update public.session_rollover_run
     set processed_count         = processed_count + v_batch_processed,
         promoted_count          = promoted_count + v_promoted,
         retained_count          = retained_count + v_retained,
         passed_out_count        = passed_out_count + v_passed_out,
         held_count              = held_count + v_held,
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

-- ----------------------------------------------------------------------------
-- Schools that have already promoted and switched session: move their running
-- bus and hostel allocations onto this year's enrolment now. A problem here
-- must not block the rest of the migration, so it is reported, not raised.
-- ----------------------------------------------------------------------------
do $$
declare
  v_tenant record;
  v_total  integer := 0;
begin
  for v_tenant in select id from public.tenant loop
    begin
      v_total := v_total + app.fn_carry_allocations_forward(v_tenant.id);
    exception when others then
      raise notice 'Allocations not carried forward for school %: %. Run select app.fn_carry_allocations_forward(''%'') after fixing.',
        v_tenant.id, sqlerrm, v_tenant.id;
    end;
  end loop;
  if v_total > 0 then
    raise notice 'Moved % running bus/hostel allocation(s) onto the current enrolment.', v_total;
  end if;
end;
$$;

notify pgrst, 'reload schema';
