-- School calendar times (audit finding CAL-01).
--
-- What was wrong
--   The calendar screen sent the date and time exactly as typed ("2026-12-15T09:00") with no time
--   zone. The database read that as UTC, and every screen shows times in Pakistan time, so an
--   event typed for 09:00 was shown at 14:00: five hours late. The calendar feed that parents
--   subscribe to on their phones was late by the same five hours. All-day holidays were not
--   affected, because the one place that counts holiday days read the stored value in UTC and so
--   got back the day that was typed.
--
-- What this file does
--   * Moves every saved event, and every campus change to an event, to the moment that was meant:
--     the typed date and time, read as Pakistan time. The app change that goes with this file saves
--     new events the same way.
--   * The two functions that read an event's days now read them in Pakistan time, to match. For
--     every existing row the day they get is the same day as before, by construction: the Pakistan
--     date of the moved value is the UTC date of the old one.
--
-- Deploy this file together with the app change. An event created by the old app after this file
-- has run (or by the new app before it) is off by five hours and has to be saved again.

set lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------
-- 1. Existing rows: the typed wall-clock time, kept, and read as Pakistan time from now on
-- ---------------------------------------------------------------------------------------------

update public.campus_event
   set starts_at = (starts_at at time zone 'UTC') at time zone 'Asia/Karachi',
       ends_at   = (ends_at   at time zone 'UTC') at time zone 'Asia/Karachi';

update public.campus_event_override
   set starts_at = (starts_at at time zone 'UTC') at time zone 'Asia/Karachi',
       ends_at   = (ends_at   at time zone 'UTC') at time zone 'Asia/Karachi'
 where starts_at is not null or ends_at is not null;

-- ---------------------------------------------------------------------------------------------
-- 2. The days of a calendar holiday are Pakistan days
-- ---------------------------------------------------------------------------------------------

-- Same function as in 20270115010000, with the two "at time zone" lines changed. It stays closed
-- to signed-in users (create or replace keeps the existing permissions).
create or replace function app.resolve_attendance_holiday_unscoped(p_tenant_id uuid, p_campus_id uuid, p_date date)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select x.name
    from (
      select h.name, 0 as source_rank, (h.campus_id is null)::int as tenant_wide
        from public.holiday_calendar h
       where h.tenant_id = p_tenant_id
         and (h.campus_id is null or h.campus_id = p_campus_id)
         and h.holiday_date = p_date
      union all
      select ve.title, 1, 0
        from public.v_effective_campus_events ve
       where ve.tenant_id = p_tenant_id
         and ve.campus_id = p_campus_id
         and ve.event_type = 'holiday'
         and not ve.is_cancelled
         and p_date between (ve.starts_at at time zone 'Asia/Karachi')::date and (ve.ends_at at time zone 'Asia/Karachi')::date
    ) x
   order by x.source_rank, x.tenant_wide, x.name
   limit 1;
$$;

revoke execute on function app.resolve_attendance_holiday_unscoped(uuid, uuid, date) from public, anon, authenticated;

-- Same function as in 20260806000600. It read the days in whatever time zone the connection
-- happened to use; it now names Pakistan time.
create or replace function public.recompute_past_holiday_impact(p_event_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_event record;
  v_affected_attendance int := 0;
begin
  perform app.fn_comm_assert_tenant((select e.tenant_id from public.campus_event e where e.id = p_event_id));
  select * into v_event
  from public.campus_event
  where id = p_event_id;

  if not found then
    raise exception 'EVENT_NOT_FOUND: Campus event % does not exist', p_event_id
      using errcode = 'P0002';
  end if;

  if v_event.event_type <> 'holiday' then
    return jsonb_build_object('recomputed', false, 'reason', 'Not a holiday event');
  end if;

  -- Example explicit recompute audit: check past attendance records during the retroactive holiday period
  select count(*) into v_affected_attendance
  from public.attendance_day ad
  where (v_event.campus_id is null or ad.campus_id = v_event.campus_id)
    and ad.attendance_date between (v_event.starts_at at time zone 'Asia/Karachi')::date
                               and (v_event.ends_at at time zone 'Asia/Karachi')::date;

  return jsonb_build_object(
    'recomputed', true,
    'event_id', p_event_id,
    'starts_at', v_event.starts_at,
    'ends_at', v_event.ends_at,
    'affected_attendance_records', v_affected_attendance,
    'recomputed_at', clock_timestamp()
  );
end;
$function$;

revoke execute on function public.recompute_past_holiday_impact(uuid) from public, anon;
grant execute on function public.recompute_past_holiday_impact(uuid) to authenticated;
