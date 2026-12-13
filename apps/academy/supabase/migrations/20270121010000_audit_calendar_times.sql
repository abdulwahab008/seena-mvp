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
--
-- Every row's old and new times are kept in app.calendar_time_fix_backup before it is moved, and
-- a row already in that table is never moved again. To see what will move before deploying, and
-- to put the old times back, see docs/attendance.md ("Times on the school calendar").

set lock_timeout = '5s';

-- ---------------------------------------------------------------------------------------------
-- 1. Existing rows: the typed wall-clock time, kept, and read as Pakistan time from now on
-- ---------------------------------------------------------------------------------------------

-- The old and new times of every row this file moves. Only the database owner reads it; nobody
-- signed in to the app can. It can be dropped once the school has checked its calendar.
create table if not exists app.calendar_time_fix_backup (
  table_name    text not null check (table_name in ('campus_event', 'campus_event_override')),
  row_id        uuid not null,
  old_starts_at timestamptz,
  old_ends_at   timestamptz,
  new_starts_at timestamptz,
  new_ends_at   timestamptz,
  moved_at      timestamptz not null default clock_timestamp(),
  primary key (table_name, row_id)
);
revoke all on app.calendar_time_fix_backup from public, anon, authenticated;

with saved as (
  insert into app.calendar_time_fix_backup (table_name, row_id, old_starts_at, old_ends_at, new_starts_at, new_ends_at)
  select 'campus_event', e.id, e.starts_at, e.ends_at,
         (e.starts_at at time zone 'UTC') at time zone 'Asia/Karachi',
         (e.ends_at   at time zone 'UTC') at time zone 'Asia/Karachi'
    from public.campus_event e
  on conflict (table_name, row_id) do nothing
  returning row_id, new_starts_at, new_ends_at
)
update public.campus_event e
   set starts_at = saved.new_starts_at,
       ends_at   = saved.new_ends_at
  from saved
 where e.id = saved.row_id;

with saved as (
  insert into app.calendar_time_fix_backup (table_name, row_id, old_starts_at, old_ends_at, new_starts_at, new_ends_at)
  select 'campus_event_override', o.id, o.starts_at, o.ends_at,
         (o.starts_at at time zone 'UTC') at time zone 'Asia/Karachi',
         (o.ends_at   at time zone 'UTC') at time zone 'Asia/Karachi'
    from public.campus_event_override o
   where o.starts_at is not null or o.ends_at is not null
  on conflict (table_name, row_id) do nothing
  returning row_id, new_starts_at, new_ends_at
)
update public.campus_event_override o
   set starts_at = saved.new_starts_at,
       ends_at   = saved.new_ends_at
  from saved
 where o.id = saved.row_id;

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
