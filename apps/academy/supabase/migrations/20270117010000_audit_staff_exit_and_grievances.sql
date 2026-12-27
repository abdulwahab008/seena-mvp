-- Audit step 3.33a: hiring, leaving and grievances (HR-10, HR-13, HR-11).
--
-- What was wrong (audit of 9 December 2026):
--   * HR-10  An HR manager who typed an email in Add Staff lost the whole form: the login
--            invitation needs a principal or the owner, its refusal undid the registration, and
--            the message said they could not register staff at all.
--   * HR-13  An exit could be signed off and completed while the person still held library books,
--            owed library fines, stood on the published timetable or was a class teacher.
--   * HR-11  A grievance about the HR manager or the owner was readable and closable by that same
--            person, and nothing about grievances was written to the audit log.
--
-- What changes:
--   * Registering staff never fails over the login. When the person registering may not hand out
--     a login, the record is saved and the answer says the login was left for the principal or
--     the owner.
--   * staff_exit_checks() says what a leaver still holds. The library item of the checklist
--     cannot be marked cleared while books or fines are out (it can still be waived with a
--     reason). An exit is not completed while the person is still on the timetable or is a class
--     teacher, unless it is a termination or a death, or the owner says to go ahead.
--   * A grievance can name the person it is about, when that person is one of those who would
--     receive it. That person cannot read it, is not told of it and cannot close it. Changes to
--     a grievance are in the audit log, without its text.

set lock_timeout = '5s';

-- ══ Registering staff (HR-10) ════════════════════════════════════════════════════════════════

create or replace function public.register_staff_member(
  p_campus_id uuid, p_full_name text, p_gender public.gender, p_id_document_type public.id_document_type default 'cnic',
  p_cnic text default null, p_passport_no text default null, p_full_name_ur text default null, p_contract_type text default 'permanent',
  p_dob date default null, p_doj date default current_date, p_mobile text default null, p_alt_mobile text default null,
  p_address text default null, p_emergency_contact text default null, p_role public.app_role default 'subject_teacher',
  p_email public.citext default null, p_department_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result        jsonb;
  v_staff_id      uuid;
  v_email         public.citext := nullif(trim(coalesce(p_email::text, '')), '')::public.citext;
  v_user          record;
  v_invite_id     uuid;
  v_login_skipped boolean := false;
begin
  if v_email is not null and p_role is null then
    raise exception 'ROLE_NOT_SET' using errcode = '22023';
  end if;
  perform app.assert_can_preset_login_role(p_role);
  v_result := public.register_staff_member_base(
    p_campus_id, p_full_name, p_gender, p_id_document_type, p_cnic, p_passport_no, p_full_name_ur, p_contract_type,
    p_dob, p_doj, p_mobile, p_alt_mobile, p_address, p_emergency_contact, coalesce(p_role, 'subject_teacher'), null, p_department_id
  );
  v_staff_id := (v_result ->> 'staff_id')::uuid;
  update public.staff set login_role = p_role where id = v_staff_id;

  if v_email is not null then
    select au.user_id, au.app_role into v_user
      from auth.users u
      join public.app_user au on au.user_id = u.id
     where lower(u.email) = lower(v_email::text)
       and au.tenant_id = app.auth_tenant_id() and au.status = 'active'
       and au.app_role::text not in ('parent', 'student')
       and not exists (select 1 from public.staff s where s.user_id = u.id);
    if found then
      update public.staff set user_id = v_user.user_id, login_role = v_user.app_role where id = v_staff_id;
    elsif app.auth_role() in ('owner', 'principal', 'super_admin') and app.fn_can_grant_role(app.auth_role(), p_role::text) then
      v_invite_id := public.invite_user(v_email, p_role, array[p_campus_id]);
      update public.tenant_invitation set staff_id = v_staff_id where id = v_invite_id;
    else
      -- Whoever registers staff may not hand out a login (invite_user decides who may). The
      -- record is kept; the login is a separate step for the principal or the owner.
      v_login_skipped := true;
    end if;
  end if;

  return v_result || jsonb_build_object('invitation_id', v_invite_id, 'login_skipped', v_login_skipped);
end;
$$;
revoke execute on function public.register_staff_member(uuid, text, public.gender, public.id_document_type, text, text, text, text, date, date, text, text, text, text, public.app_role, public.citext, uuid) from public, anon;
grant execute on function public.register_staff_member(uuid, text, public.gender, public.id_document_type, text, text, text, text, date, date, text, text, text, text, public.app_role, public.citext, uuid) to authenticated;

-- ══ Leaving: what the person still holds (HR-13) ═════════════════════════════════════════════

alter table public.staff_exit add column teaching_left_assigned boolean not null default false;
comment on column public.staff_exit.teaching_left_assigned is
  'True when the exit was completed while the person was still on the published timetable or a class teacher (the owner said to go ahead, or it was a termination or a death).';

-- Books, fines, timetable periods and class-teacher duties hang on the person''s login, so
-- someone who never had a login holds none of them.
create or replace function app.fn_staff_exit_checks(p_staff_id uuid, p_last_working_date date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'loans_out', (select count(*) from public.library_loan l
                   where l.tenant_id = s.tenant_id and l.borrower_id = s.user_id and l.returned_at is null),
    'fines_paisa', (select coalesce(sum(f.amount), 0)::bigint from public.library_fine f
                     where f.tenant_id = s.tenant_id and f.borrower_id = s.user_id and f.status = 'outstanding'),
    'timetable_periods', (select count(*) from public.timetable_slot ts
                            join public.timetable_version v on v.id = ts.timetable_version_id
                           where ts.tenant_id = s.tenant_id and ts.staff_id = s.user_id and v.status = 'PUBLISHED'
                             and (v.effective_to is null or v.effective_to > p_last_working_date)),
    'class_teacher_of', (select coalesce(jsonb_agg(x.label order by x.label), '[]'::jsonb)
                           from (select distinct cl.name_en || ' ' || cs.name as label
                                   from public.section_class_teacher ct
                                   join public.class_section cs on cs.id = ct.section_id
                                   join public.class_level cl on cl.id = cs.class_level_id
                                  where ct.tenant_id = s.tenant_id and ct.staff_id = s.user_id
                                    and ct.effective_from <= greatest(p_last_working_date, app.fn_karachi_today())
                                    and (ct.effective_to is null or ct.effective_to > p_last_working_date)) x))
    from public.staff s
   where s.id = p_staff_id;
$$;
revoke execute on function app.fn_staff_exit_checks(uuid, date) from public, anon, authenticated;

-- For the exit screen. Read by the people who can open the exit.
create or replace function public.staff_exit_checks(p_exit_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_exit public.staff_exit%rowtype;
begin
  select * into v_exit from public.staff_exit where id = p_exit_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'EXIT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner', 'hr_manager', 'principal', 'vice_principal', 'accountant', 'librarian')
     or (app.auth_role() not in ('super_admin', 'owner') and not (v_exit.campus_id = any (app.auth_campus_ids()))) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return app.fn_staff_exit_checks(v_exit.staff_id, v_exit.last_working_date);
end;
$$;
revoke execute on function public.staff_exit_checks(uuid) from public, anon;
grant execute on function public.staff_exit_checks(uuid) to authenticated;

-- The library signs off "Library dues" only when nothing is out. HR can still waive the item
-- with a reason, which is recorded on it.
create or replace function public.clear_exit_item(p_exit_id uuid, p_item_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_exit   public.staff_exit%rowtype;
  v_item   public.staff_clearance_item%rowtype;
  v_checks jsonb;
begin
  v_exit := app.fn_exit_for_update(p_exit_id);
  select * into v_item from public.staff_clearance_item where exit_id = p_exit_id and item_code = p_item_code for update;
  if not found then
    raise exception 'ITEM_NOT_FOUND' using errcode = 'P0002';
  end if;
  -- Only the owning department signs an item off.
  if app.auth_role() <> v_item.owner_role then
    raise exception 'NOT_ITEM_OWNER' using errcode = '42501';
  end if;
  if v_item.item_code = 'library_dues' then
    v_checks := app.fn_staff_exit_checks(v_exit.staff_id, v_exit.last_working_date);
    if (v_checks ->> 'loans_out')::int > 0 or (v_checks ->> 'fines_paisa')::bigint > 0 then
      raise exception 'LIBRARY_NOT_CLEAR' using errcode = '55000',
        detail = format('%s books not returned, %s paisa of fines outstanding', v_checks ->> 'loans_out', v_checks ->> 'fines_paisa');
    end if;
  end if;
  update public.staff_clearance_item
     set cleared_by = (select auth.uid()), cleared_at = clock_timestamp(), waiver_reason = null, waived_by = null, waived_at = null
   where id = v_item.id;
  update public.staff_exit set status = 'clearance' where id = p_exit_id and status = 'initiated';
end;
$$;
revoke execute on function public.clear_exit_item(uuid, text) from public, anon;
grant execute on function public.clear_exit_item(uuid, text) to authenticated;

-- Completing cuts the person's access. Before that:
--   * books borrowed after the library signed off are caught here (a waived item stays waived);
--   * a person still on the published timetable, or still a class teacher, is not let go until
--     those are given to someone else. A termination or a death is immediate, and the owner can
--     say to go ahead; either way the exit records that teaching was left assigned.
drop function if exists public.complete_staff_exit(uuid);
create function public.complete_staff_exit(p_exit_id uuid, p_leave_teaching boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_exit        public.staff_exit%rowtype;
  v_staff       public.staff%rowtype;
  v_outstanding text;
  v_checks      jsonb;
  v_teaching    boolean;
begin
  v_exit := app.fn_exit_for_update(p_exit_id);
  if app.auth_role() not in ('super_admin', 'owner', 'hr_manager') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select string_agg(o.item_name, ', ' order by o.item_name) into v_outstanding from public.get_outstanding_clearance_items(p_exit_id) o;
  if v_outstanding is not null then
    raise exception 'CLEARANCE_OUTSTANDING: %', v_outstanding using errcode = '55000';
  end if;
  -- Access must not be cut before the person's last day (termination and death are immediate).
  if v_exit.exit_type not in ('termination', 'death') and v_exit.last_working_date > app.fn_karachi_today() then
    raise exception 'LAST_WORKING_DATE_NOT_REACHED' using errcode = '55000';
  end if;

  v_checks := app.fn_staff_exit_checks(v_exit.staff_id, v_exit.last_working_date);
  if ((v_checks ->> 'loans_out')::int > 0 or (v_checks ->> 'fines_paisa')::bigint > 0)
     and exists (select 1 from public.staff_clearance_item i
                  where i.exit_id = p_exit_id and i.item_code = 'library_dues' and i.waived_at is null) then
    raise exception 'LIBRARY_NOT_CLEAR' using errcode = '55000',
      detail = format('%s books not returned, %s paisa of fines outstanding', v_checks ->> 'loans_out', v_checks ->> 'fines_paisa');
  end if;
  v_teaching := (v_checks ->> 'timetable_periods')::int > 0 or jsonb_array_length(v_checks -> 'class_teacher_of') > 0;
  if v_teaching and v_exit.exit_type not in ('termination', 'death') then
    if not coalesce(p_leave_teaching, false) then
      raise exception 'STILL_TEACHING' using errcode = '55000',
        detail = format('%s timetable periods a week, class teacher of %s sections',
                        v_checks ->> 'timetable_periods', jsonb_array_length(v_checks -> 'class_teacher_of'));
    end if;
    if app.auth_role() not in ('super_admin', 'owner') then
      raise exception 'FORBIDDEN' using errcode = '42501', detail = 'only the owner completes an exit that leaves teaching assigned';
    end if;
  end if;

  select * into v_staff from public.staff where id = v_exit.staff_id for update;
  update public.staff set employment_status = 'exited' where id = v_staff.id;
  update public.staff_exit
     set status = 'completed', completed_at = clock_timestamp(), completed_by = (select auth.uid()), teaching_left_assigned = v_teaching
   where id = p_exit_id;
  perform app.fn_revoke_staff_access(v_staff.user_id);
end;
$$;
revoke execute on function public.complete_staff_exit(uuid, boolean) from public, anon;
grant execute on function public.complete_staff_exit(uuid, boolean) to authenticated;

-- ══ Grievances (HR-11) ═══════════════════════════════════════════════════════════════════════

alter table public.staff_grievance add column about_user_id uuid references auth.users(id);
comment on column public.staff_grievance.about_user_id is
  'Set when the grievance is about one of the people who would otherwise receive it (owner, HR manager, super admin). That person cannot read, be told of or close it.';

drop policy staff_grievance_read on public.staff_grievance;
-- Principals are left out on purpose: a grievance may be about them. And a grievance that names
-- a handler is hidden from that handler.
create policy staff_grievance_read on public.staff_grievance for select to authenticated
  using (tenant_id = app.auth_tenant_id()
         and (raised_by = (select auth.uid())
              or (app.auth_role() in ('super_admin', 'owner', 'hr_manager')
                  and about_user_id is distinct from (select auth.uid()))));

-- The people a grievance goes to, for the "who is this about" list on the form.
create or replace function public.staff_grievance_handlers()
returns table (user_id uuid, full_name text, app_role text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if app.auth_tenant_id() is null or app.auth_role() in ('parent', 'student', 'none') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return query
    select u.user_id, u.full_name, u.app_role::text
      from public.app_user u
     where u.tenant_id = app.auth_tenant_id() and u.status = 'active'
       and u.app_role in ('super_admin', 'owner', 'hr_manager')
       and u.user_id <> (select auth.uid())
     order by u.full_name;
end;
$$;
revoke execute on function public.staff_grievance_handlers() from public, anon;
grant execute on function public.staff_grievance_handlers() to authenticated;

drop function if exists public.raise_staff_grievance(text, text, text);
create function public.raise_staff_grievance(p_category text, p_subject text, p_description text, p_about_user_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.auth_tenant_id();
  v_id     uuid;
begin
  if v_tenant is null or app.auth_role() in ('parent', 'student', 'none') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_about_user_id is not null and (
       p_about_user_id = (select auth.uid())
       or not exists (select 1 from public.app_user u
                       where u.user_id = p_about_user_id and u.tenant_id = v_tenant and u.status = 'active'
                         and u.app_role in ('super_admin', 'owner', 'hr_manager'))) then
    raise exception 'ABOUT_INVALID' using errcode = '22023';
  end if;
  -- A grievance nobody can receive would only look as if it had been heard.
  if not exists (select 1 from public.app_user u
                  where u.tenant_id = v_tenant and u.status = 'active'
                    and u.app_role in ('super_admin', 'owner', 'hr_manager')
                    and u.user_id <> (select auth.uid())
                    and u.user_id is distinct from p_about_user_id) then
    raise exception 'NO_HANDLER' using errcode = '55000';
  end if;
  insert into public.staff_grievance (tenant_id, category, subject, description, about_user_id)
  values (v_tenant, p_category, btrim(p_subject), btrim(p_description), p_about_user_id)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.raise_staff_grievance(text, text, text, uuid) from public, anon;
grant execute on function public.raise_staff_grievance(text, text, text, uuid) to authenticated;

create or replace function public.handle_staff_grievance(p_id uuid, p_status text, p_resolution text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.auth_tenant_id() is null or app.auth_role() not in ('super_admin', 'owner', 'hr_manager') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_status not in ('in_review', 'resolved', 'dismissed') then
    raise exception 'STATUS_INVALID' using errcode = '22023';
  end if;
  if p_status in ('resolved', 'dismissed') and nullif(btrim(coalesce(p_resolution, '')), '') is null then
    raise exception 'RESOLUTION_REQUIRED' using errcode = '22023';
  end if;
  -- Not your own, and not one that is about you: to you, that one does not exist.
  update public.staff_grievance
     set status = p_status,
         resolution = coalesce(nullif(btrim(p_resolution), ''), resolution),
         handled_by = auth.uid(),
         resolved_at = case when p_status in ('resolved', 'dismissed') then now() end
   where id = p_id and tenant_id = app.auth_tenant_id() and status not in ('resolved', 'dismissed')
     and raised_by <> (select auth.uid())
     and about_user_id is distinct from (select auth.uid());
  if not found then
    raise exception 'GRIEVANCE_NOT_FOUND' using errcode = 'P0002';
  end if;
end;
$$;
revoke execute on function public.handle_staff_grievance(uuid, text, text) from public, anon;
grant execute on function public.handle_staff_grievance(uuid, text, text) to authenticated;

-- The bell: a new grievance reaches HR and the owner, never the person it is about. When it
-- names one of them, the school's super admin is told as well, so that somebody always is.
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
     where u.tenant_id = new.tenant_id and u.status = 'active'
       and (u.app_role in ('hr_manager', 'owner') or (new.about_user_id is not null and u.app_role = 'super_admin'))
       and u.user_id <> new.raised_by
       and u.user_id is distinct from new.about_user_id;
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

-- The audit log records who raised, moved and closed a grievance and when, not what it says:
-- the owner reads the audit log, and a grievance may be about the owner.
insert into public.audit_redacted_column (table_name, column_name) values
  ('staff_grievance', 'subject'),
  ('staff_grievance', 'description'),
  ('staff_grievance', 'resolution')
on conflict do nothing;

drop trigger if exists staff_grievance_audit on public.staff_grievance;
create trigger staff_grievance_audit after insert or update or delete on public.staff_grievance
  for each row execute function app.tg_audit_row();

-- The school's own data export is run by the owner. A grievance that names a person stays out
-- of it for the same reason.
update public.tenant_export_source
   set tenant_filter = 't.tenant_id = $1 and t.about_user_id is null'
 where table_key = 'staff_grievance';
