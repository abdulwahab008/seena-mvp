-- When a substitute took over a flagged invigilation duty, the substitution task was resolved but the flagged duty
-- stayed 'substitution_needed'. The roster kept showing "needs a substitute" in red for a paper that was covered,
-- and the excluded teacher still saw it under My duties. The replaced duty is now closed as soon as its task is
-- resolved with a replacement; removing a duty by hand already cancels it.

create or replace function app.tg_substitution_resolved_close_duty()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.invigilation_duty set status = 'cancelled' where id = new.duty_id and status = 'substitution_needed';
  return null;
end;
$$;

revoke execute on function app.tg_substitution_resolved_close_duty() from public, anon, authenticated;

create trigger trg_substitution_resolved_close_duty
  after update of status on public.invigilation_substitution_task
  for each row
  when (old.status = 'open' and new.status = 'resolved' and new.replacement_staff_id is not null)
  execute function app.tg_substitution_resolved_close_duty();

-- Duties already left flagged after a replacement.
update public.invigilation_duty d
   set status = 'cancelled'
  from public.invigilation_substitution_task t
 where t.duty_id = d.id and t.status = 'resolved' and t.replacement_staff_id is not null and d.status = 'substitution_needed';
