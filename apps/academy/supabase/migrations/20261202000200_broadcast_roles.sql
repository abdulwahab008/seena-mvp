-- Any staff member could message every parent. schedule_campaign() only checked the role for an emergency bypass,
-- publish_circular() checked only the school, and both tables let every staff role write. A teacher or an accountant
-- could open Scheduled Sends or Circulars by URL and queue an SMS blast or publish a circular to all parents.
--
-- Writing a campaign or a circular is now limited to the roles that see those pages: leadership and the front
-- office. The check is a trigger, so it covers every path at once (the RPCs, drafts, cancel, edit and delete).
-- Writes with no signed-in user (the dispatcher's cron run) are unaffected.

create or replace function app.tg_broadcast_role_check()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- 'none' is a call with no signed-in user (cron, service role); table RLS already keeps out signed-in users with no school.
  if app.auth_role() not in ('none', 'super_admin', 'owner', 'principal', 'vice_principal', 'admissions_officer', 'receptionist') then
    raise exception 'FORBIDDEN: only leadership and the front office can send to parents' using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;

revoke execute on function app.tg_broadcast_role_check() from public, anon, authenticated;

create trigger trg_message_campaign_role_check
  before insert or update or delete on public.message_campaign
  for each row execute function app.tg_broadcast_role_check();

create trigger trg_circular_role_check
  before insert or update or delete on public.circular
  for each row execute function app.tg_broadcast_role_check();

-- The same pages' settings had the same gap: any staff member could change the school's quiet hours and seasonal
-- overrides, or add an automatic message rule.
create trigger trg_tenant_comm_policy_role_check
  before insert or update or delete on public.tenant_comm_policy
  for each row execute function app.tg_broadcast_role_check();

create trigger trg_comm_quiet_hours_override_role_check
  before insert or update or delete on public.comm_quiet_hours_override
  for each row execute function app.tg_broadcast_role_check();

create trigger trg_comm_trigger_rule_role_check
  before insert or update or delete on public.comm_trigger_rule
  for each row execute function app.tg_broadcast_role_check();

-- The emergency bypass log is the audit trail for sending in quiet hours: schedule_campaign() writes it, and nobody
-- may edit or delete it afterwards (it could be emptied by any staff member).
create or replace function app.tg_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if app.auth_role() <> 'none' then
    raise exception 'FORBIDDEN: % is append-only', tg_table_name using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;

revoke execute on function app.tg_append_only() from public, anon, authenticated;

create trigger trg_quiet_hours_bypass_log_role_check
  before insert on public.quiet_hours_bypass_log
  for each row execute function app.tg_broadcast_role_check();

create trigger trg_quiet_hours_bypass_log_append_only
  before update or delete on public.quiet_hours_bypass_log
  for each row execute function app.tg_append_only();

-- comm_trigger_fire is the record that stops an automatic message going out twice. Inserts happen in whoever's
-- session raised the event (a teacher marking a student absent), but changing or deleting a fire is the triggers
-- page's or the dispatcher's job: a deleted fire is sent again.
create trigger trg_comm_trigger_fire_role_check
  before update or delete on public.comm_trigger_fire
  for each row execute function app.tg_broadcast_role_check();
