-- Audit step 3.33b (HR-18): a bus seat is checked for the whole time the student will ride.
--
-- What was wrong (ACADEMY_AUDIT.md, HR-18): seats were counted on the start date only. With 38
-- riders today on a 40-seat bus and 2 more already booked to start next month, a third student
-- could be given a seat from today: on the start date 38 < 40. From next month the bus had 41
-- riders. The same happened when a smaller bus was due to take over the route later.
--
-- The rule now: a new allocation has no end date, so the count is made on its start date and
-- again on every later date on which the route gains a rider or changes its bus. If any of
-- those days would be over the bus's seats, the allocation is refused with ROUTE_FULL and the
-- date from which the route is full. A day on which no bus is assigned yet is not judged,
-- except the start date itself, which must have one (as before).
create or replace function app.fn_transport_allocate(p_student_id uuid, p_pickup_stop uuid, p_drop_stop uuid, p_from date, p_ignore_student_seat boolean)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_enrol   public.enrolment%rowtype;
  v_pick    public.transport_stop%rowtype;
  v_drop    public.transport_stop%rowtype;
  v_route   public.transport_route%rowtype;
  v_id      uuid;
  r         record;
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

  for r in
    select d.day,
           (select v.seat_capacity
              from public.transport_trip_assignment ta
              join public.transport_vehicle v on v.id = ta.vehicle_id
             where ta.route_id = v_route.id and ta.effective_from <= d.day and (ta.effective_to is null or ta.effective_to >= d.day)
             limit 1) as seats,
           (select count(*)::int
              from public.transport_allocation a
             where a.route_id = v_route.id and a.starts_on <= d.day and (a.ends_on is null or a.ends_on >= d.day)
               and not (p_ignore_student_seat and a.student_id = p_student_id)) as taken
      from (
        select p_from as day
        union
        select a.starts_on from public.transport_allocation a where a.route_id = v_route.id and a.starts_on > p_from
        union
        select ta.effective_from from public.transport_trip_assignment ta where ta.route_id = v_route.id and ta.effective_from > p_from
      ) d
     order by d.day
  loop
    if r.seats is null then
      if r.day = p_from then
        raise exception 'ROUTE_NO_VEHICLE' using errcode = '22023';
      end if;
      continue;
    end if;
    if r.taken >= r.seats then
      if r.day = p_from then
        raise exception 'ROUTE_FULL (%/%)', r.taken, r.seats using errcode = '53400';
      end if;
      raise exception 'ROUTE_FULL (%/%) from %', r.taken, r.seats, r.day using errcode = '53400',
        hint = 'Students already booked to start later, or a smaller bus due on that date, take the last seats.';
    end if;
  end loop;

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
$$;
revoke execute on function app.fn_transport_allocate(uuid, uuid, uuid, date, boolean) from public, anon, authenticated;
