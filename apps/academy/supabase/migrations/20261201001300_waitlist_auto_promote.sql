-- The waitlist moved forward only when an offer lapsed or was declined. A seat freed any other way (a new section, a
-- section given more seats, an enrolled student leaving, transferring or being deleted) promoted nobody, so the seat
-- sat empty while applicants waited. Each of those now promotes from the waitlist until the seats or the queue run out.

create or replace function app.fn_fill_from_waitlist(p_campus_id uuid, p_session_id uuid, p_class_level_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  -- Cheap exit first: most seat changes happen in classes with nobody waiting, or in a finished session.
  if not exists (
    select 1 from public.admission_waitlist
     where campus_id = p_campus_id and session_id = p_session_id and class_level_id = p_class_level_id and status = 'waiting'
  ) or not exists (
    select 1 from public.academic_session where id = p_session_id and ends_on >= current_date
  ) then
    return;
  end if;

  loop
    exit when not (app.fn_promote_waitlist_internal(p_campus_id, p_session_id, p_class_level_id) ->> 'promoted')::boolean;
  end loop;
end;
$$;

create or replace function app.tg_section_seats_promote_waitlist()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.is_active then
    perform app.fn_fill_from_waitlist(new.campus_id, new.session_id, new.class_level_id);
  end if;
  return null;
end;
$$;

create trigger trg_section_seats_promote_waitlist
  after insert or update of capacity, is_active on public.class_section
  for each row execute function app.tg_section_seats_promote_waitlist();

create or replace function app.tg_enrolment_seat_freed_promote_waitlist()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status <> 'active' or old.deleted_at is not null then
    return null;
  end if;
  if tg_op = 'UPDATE'
     and new.status = 'active' and new.deleted_at is null
     and (new.campus_id, new.session_id, new.class_level_id) = (old.campus_id, old.session_id, old.class_level_id) then
    return null;
  end if;
  perform app.fn_fill_from_waitlist(old.campus_id, old.session_id, old.class_level_id);
  return null;
end;
$$;

create trigger trg_enrolment_seat_freed_promote_waitlist
  after update of status, deleted_at, campus_id, session_id, class_level_id or delete on public.enrolment
  for each row execute function app.tg_enrolment_seat_freed_promote_waitlist();

-- The triggers run as definer so a write by any role (an RPC, a service-role job) can promote; nobody calls these directly.
revoke execute on function app.fn_fill_from_waitlist(uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function app.tg_section_seats_promote_waitlist() from public, anon, authenticated;
revoke execute on function app.tg_enrolment_seat_freed_promote_waitlist() from public, anon, authenticated;
