-- Grievances and disciplinary entries now tell the people involved, through the bell
-- (user_notification), instead of waiting for someone to open the page:
--   * a new grievance reaches HR and the owner (never the principal: it may be about them),
--     without the name of the person who raised it;
--   * HR moving or closing a grievance reaches the person who raised it;
--   * every disciplinary entry reaches the staff member it is about, who can now read their own
--     entries (on My Work). Until now only HR, the owner and the issuer could.

create or replace function app.tg_grievance_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.user_notification (tenant_id, user_id, kind, title, body, link)
    select new.tenant_id, u.user_id, 'grievance', 'New grievance: ' || new.subject, 'A staff member raised a grievance about ' || new.category || '.', '/staff/grievances'
      from public.app_user u
     where u.tenant_id = new.tenant_id and u.app_role in ('hr_manager', 'owner') and u.status = 'active';
  elsif new.status is distinct from old.status then
    insert into public.user_notification (tenant_id, user_id, kind, title, body, link)
    values (new.tenant_id, new.raised_by, 'grievance',
            'Your grievance is ' || case new.status when 'in_review' then 'being looked at' when 'resolved' then 'resolved' when 'dismissed' then 'closed' else new.status end
              || ': ' || new.subject,
            new.resolution, '/staff/grievances');
  end if;
  return new;
end;
$$;
revoke execute on function app.tg_grievance_notify() from public, anon, authenticated;

drop trigger if exists trg_grievance_notify on public.staff_grievance;
create trigger trg_grievance_notify after insert or update of status on public.staff_grievance
  for each row execute function app.tg_grievance_notify();

create or replace function app.tg_disciplinary_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
begin
  select user_id into v_user from public.staff where id = new.staff_id;
  if v_user is null then
    return new;
  end if;
  insert into public.user_notification (tenant_id, user_id, kind, title, body, link)
  values (new.tenant_id, v_user, 'disciplinary',
          case
            when new.supersedes_id is not null and new.action_type <> 'reinstatement' then 'An outcome was recorded on your disciplinary matter'
            else case new.action_type
                   when 'warning' then 'You have received a warning'
                   when 'show_cause' then 'You have received a show-cause notice'
                   when 'inquiry' then 'An inquiry has been opened'
                   when 'suspension' then 'You have been suspended'
                   when 'termination' then 'Your employment has been terminated'
                   when 'reinstatement' then 'You have been reinstated'
                   else 'A disciplinary entry was recorded'
                 end
          end,
          case when new.response_due_on is not null then 'Please reply to HR by ' || to_char(new.response_due_on, 'DD Mon YYYY') || '.' end,
          '/my-work');
  return new;
end;
$$;
revoke execute on function app.tg_disciplinary_notify() from public, anon, authenticated;

drop trigger if exists trg_disciplinary_notify on public.staff_disciplinary;
create trigger trg_disciplinary_notify after insert on public.staff_disciplinary
  for each row execute function app.tg_disciplinary_notify();

drop policy if exists disciplinary_self_read on public.staff_disciplinary;
create policy disciplinary_self_read on public.staff_disciplinary for select to authenticated
  using (tenant_id = app.auth_tenant_id()
         and exists (select 1 from public.staff s where s.id = staff_disciplinary.staff_id and s.user_id = (select auth.uid())));
