-- The substitute hears about a cover in the app (the bell icon): when given one, and when it is taken away.

create function app.tg_substitution_notify()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  r public.timetable_substitution := case when tg_op = 'DELETE' then old else new end;
  v_what text;
begin
  if tg_op = 'UPDATE' and new.substitute_staff_id is not distinct from old.substitute_staff_id then
    return new;
  end if;
  select format('%s %s, period %s on %s', cl.name_en, cs.name, ts.period_no, to_char(r.sub_date, 'FMDy FMDD Mon'))
         || coalesce(' (' || sub.name_en || ')', '')
    into v_what
    from public.timetable_slot ts
    join public.class_section cs on cs.id = ts.section_id
    join public.class_level cl on cl.id = cs.class_level_id
    left join public.subject sub on sub.id = ts.subject_id
   where ts.id = r.slot_id;

  if tg_op in ('UPDATE', 'DELETE') and old.substitute_staff_id is not null then
    insert into public.user_notification (tenant_id, user_id, kind, title, body, link)
    values (old.tenant_id, old.substitute_staff_id, 'cover', 'Cover cancelled: ' || v_what, 'You no longer need to take this period.', '/my-timetable');
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.substitute_staff_id is not null then
    insert into public.user_notification (tenant_id, user_id, kind, title, body, link)
    select new.tenant_id, new.substitute_staff_id, 'cover', 'You are covering ' || v_what,
           'For ' || coalesce((select u.full_name from public.app_user u where u.user_id = new.absent_staff_id), 'a colleague') || '.',
           '/my-timetable';
  end if;
  return r;
end;
$$;

create trigger trg_substitution_notify
after insert or update of substitute_staff_id or delete on public.timetable_substitution
for each row execute function app.tg_substitution_notify();
