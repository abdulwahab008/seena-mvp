-- Audit step 0.3: things that could be done signed out, or by any signed-in account, and
-- should not be.
--
-- What was wrong (ids are from ACADEMY_AUDIT.md):
--  SEC-07    generate_guardian_ics_token could be run signed out with any parent's id, the links
--            were stored as plain text and never expired.
--  PORTAL-03 add_ticket_message, resolve_ticket and reopen_ticket acted on any complaint whose id
--            the caller knew (two of them signed out), and every active account, parents included,
--            counted as "staff" for internal notes and for the first-reply clock.
--  SEC-12    change_student_password let any signed-in account (staff included) set a 6-character
--            password on itself without the current one, around the 10-character rule.
--  SEC-09    anyone, signed out, could insert an inbound SMS for any school and so opt a chosen
--            parent out of messages.
--  SEC-16    campus_class_level and staff_department were readable by parent and student sessions
--            although they are not on the portal list (the project's own portal_roles_boundary
--            test failed on them).
--  SEC-13    anyone holding the public key could register an account and receive a signed-in
--            session. The switch itself is an auth setting; section 6 is what the guardian
--            activation page needs once it is off.

-- ── 1. calendar links (SEC-07) ────────────────────────────────────────────────────────────────
-- Only the SHA-256 of a link is kept, so reading the table no longer gives working links.
create or replace function app.fn_ics_token_hash(p_token text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
$$;

revoke all on function app.fn_ics_token_hash(text) from public, anon, authenticated;

-- Links issued so far are 48 hex characters of plain text; a hash is 64, so this runs once only.
update public.guardian_ics_token
   set token_hash = app.fn_ics_token_hash(token_hash)
 where token_hash ~ '^[0-9a-f]{48}$';

alter table public.guardian_ics_token add column if not exists expires_at timestamptz;
update public.guardian_ics_token set expires_at = created_at + interval '1 year' where expires_at is null;
alter table public.guardian_ics_token
  alter column expires_at set default (clock_timestamp() + interval '1 year'),
  alter column expires_at set not null;

comment on column public.guardian_ics_token.token_hash is
  'SHA-256 (hex) of the calendar link token. The token itself is shown once, when it is created.';
comment on column public.guardian_ics_token.expires_at is
  'The link stops working at this time; a new one has to be created.';

-- Rows are written by the functions below only.
revoke all on public.guardian_ics_token from anon;
revoke insert, update, delete, truncate, references, trigger on public.guardian_ics_token from authenticated;

create or replace function public.generate_guardian_ics_token(p_guardian_id uuid default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_backend boolean := app.fn_is_backend_session();
  v_leadership boolean := app.auth_role() in ('super_admin', 'owner', 'principal');
  v_guardian record;
  v_token text;
begin
  if v_uid is null and not v_backend then
    raise exception 'FORBIDDEN: sign in to create a calendar link' using errcode = '42501';
  end if;

  if p_guardian_id is not null then
    select g.id, g.tenant_id, g.auth_user_id into v_guardian
      from public.guardian g
     where g.id = p_guardian_id;
  else
    -- the caller's own guardian record
    select g.id, g.tenant_id, g.auth_user_id into v_guardian
      from public.guardian g
     where g.auth_user_id = v_uid
     order by (g.tenant_id = app.auth_tenant_id()) desc nulls last, g.id
     limit 1;

    -- school leadership previewing the feed from the calendar screen
    if v_guardian.id is null and v_leadership then
      select g.id, g.tenant_id, g.auth_user_id into v_guardian
        from public.guardian g
       where g.tenant_id = app.auth_tenant_id()
       order by g.id
       limit 1;
    end if;
  end if;

  if v_guardian.id is null then
    raise exception 'GUARDIAN_NOT_FOUND: No guardian profile associated with current session.'
      using errcode = 'P0002';
  end if;

  -- A link is created by the parent it belongs to, or by the leadership of that parent's school.
  if not (
    v_backend
    or v_guardian.auth_user_id = v_uid
    or (v_leadership and v_guardian.tenant_id = app.auth_tenant_id())
  ) then
    raise exception 'FORBIDDEN: this calendar link belongs to another family' using errcode = '42501';
  end if;

  v_token := encode(extensions.gen_random_bytes(24), 'hex');

  insert into public.guardian_ics_token (tenant_id, guardian_id, token_hash)
  values (v_guardian.tenant_id, v_guardian.id, app.fn_ics_token_hash(v_token));

  return v_token;
end;
$$;

revoke all on function public.generate_guardian_ics_token(uuid) from public, anon;
grant execute on function public.generate_guardian_ics_token(uuid) to authenticated, service_role;

create or replace function public.revoke_guardian_ics_token(p_token text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row record;
begin
  select t.id, t.tenant_id, g.auth_user_id into v_row
    from public.guardian_ics_token t
    join public.guardian g on g.id = t.guardian_id
   where t.token_hash = app.fn_ics_token_hash(p_token)
     and t.revoked_at is null;

  if not found then
    return false;
  end if;

  if not (
    app.fn_is_backend_session()
    or v_row.auth_user_id = (select auth.uid())
    or (v_row.tenant_id = app.auth_tenant_id() and app.auth_role() in ('super_admin', 'owner', 'principal'))
  ) then
    raise exception 'FORBIDDEN: this calendar link belongs to another family' using errcode = '42501';
  end if;

  update public.guardian_ics_token
     set revoked_at = clock_timestamp()
   where id = v_row.id;

  return true;
end;
$$;

revoke all on function public.revoke_guardian_ics_token(text) from public, anon;
grant execute on function public.revoke_guardian_ics_token(text) to authenticated, service_role;

-- The feed itself: the link is looked up by its hash, and an expired link is refused the same way
-- as a revoked one. Still run only by the feed page, with the service key.
create or replace function public.get_guardian_ics_events(p_token text)
returns table (
  event_id uuid,
  campus_id uuid,
  campus_name text,
  title text,
  description text,
  event_type text,
  starts_at timestamptz,
  ends_at timestamptz,
  is_all_day boolean,
  hijri_label text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_token_row record;
  v_active_campuses uuid[];
begin
  select * into v_token_row
    from public.guardian_ics_token
   where token_hash = app.fn_ics_token_hash(p_token);

  if not found or v_token_row.revoked_at is not null or v_token_row.expires_at <= clock_timestamp() then
    raise exception 'UNAUTHORIZED: Invalid or revoked feed token'
      using errcode = '42501';
  end if;

  -- campuses where this guardian has active enrolled children
  select array_agg(distinct s.campus_id) into v_active_campuses
    from public.student s
    join public.student_guardian sg on sg.student_id = s.id and sg.to_date is null
   where sg.guardian_id = v_token_row.guardian_id
     and s.status = 'active';

  if v_active_campuses is null or cardinality(v_active_campuses) = 0 then
    return;
  end if;

  return query
  select
    ve.event_id,
    ve.campus_id,
    c.name as campus_name,
    ve.title,
    ve.description,
    ve.event_type,
    ve.starts_at,
    ve.ends_at,
    ve.is_all_day,
    ve.hijri_label
  from public.v_effective_campus_events ve
  join public.campus c on c.id = ve.campus_id
  where ve.campus_id = any (v_active_campuses)
    and not ve.is_cancelled
  order by ve.starts_at asc;
end;
$$;

revoke all on function public.get_guardian_ics_events(text) from public, anon, authenticated;
grant execute on function public.get_guardian_ics_events(text) to service_role;

-- ── 2. complaint tickets (PORTAL-03) ──────────────────────────────────────────────────────────
-- Who the caller is to one complaint, by the same rule as the ticket_participant_scope policy:
--   'staff'   staff of the ticket's school who cover its campus (owner and super admin: any campus)
--   'family'  the person who opened it, or a guardian of the student it is about
--   'backend' the service role, cron or a direct database session
--   null      everyone else, signed out included
create or replace function app.fn_ticket_party(p_ticket_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when app.fn_is_backend_session() then 'backend'
    when (select auth.uid()) is null then null
    when t.tenant_id = app.auth_tenant_id()
         and app.auth_role() not in ('parent', 'student', 'none')
         and (app.auth_role() in ('super_admin', 'owner') or t.campus_id = any (app.auth_campus_ids()))
      then 'staff'
    when t.tenant_id = app.auth_tenant_id()
         and (
           t.creator_user_id = (select auth.uid())
           or (t.student_id is not null and t.student_id = any (app.auth_guardian_student_ids()))
         )
      then 'family'
  end
  from public.support_ticket t
  where t.id = p_ticket_id;
$$;

revoke all on function app.fn_ticket_party(uuid) from public, anon;
grant execute on function app.fn_ticket_party(uuid) to authenticated, service_role;

create or replace function public.add_ticket_message(p_ticket_id uuid, p_body text, p_is_internal boolean default false)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ticket record;
  v_user_id uuid := (select auth.uid());
  v_party text := app.fn_ticket_party(p_ticket_id);
  v_is_staff boolean;
  v_msg_id uuid := gen_random_uuid();
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select t.* into v_ticket
    from public.support_ticket t
   where t.id = p_ticket_id;

  -- A ticket the caller has no part in looks the same as one that does not exist.
  if not found or v_party is null or v_party not in ('staff', 'family') then
    raise exception 'Ticket not found' using errcode = 'P0002';
  end if;

  v_is_staff := v_party = 'staff';

  if coalesce(p_is_internal, false) and not v_is_staff then
    raise exception 'Internal notes can only be authored by school staff' using errcode = '42501';
  end if;

  if p_body is null or length(trim(p_body)) = 0 then
    raise exception 'Message body cannot be empty' using errcode = '23514';
  end if;

  insert into public.ticket_message (id, tenant_id, ticket_id, author_id, body, is_internal, created_at)
  values (v_msg_id, v_ticket.tenant_id, p_ticket_id, v_user_id, trim(p_body), coalesce(p_is_internal, false), clock_timestamp());

  -- A public reply from staff starts the ticket and stops the first-reply clock. A message from
  -- the family never does.
  if v_is_staff and not coalesce(p_is_internal, false) then
    update public.support_ticket
       set first_staff_reply_at = coalesce(first_staff_reply_at, clock_timestamp()),
           status = case when status = 'open' then 'in_progress' else status end,
           updated_at = clock_timestamp()
     where id = p_ticket_id;
  else
    update public.support_ticket
       set updated_at = clock_timestamp()
     where id = p_ticket_id;
  end if;

  return v_msg_id;
end;
$$;

-- Resolving is the school's decision.
create or replace function public.resolve_ticket(p_ticket_id uuid, p_resolution_note text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ticket record;
  v_party text := app.fn_ticket_party(p_ticket_id);
  v_user_id uuid;
begin
  select * into v_ticket
    from public.support_ticket
   where id = p_ticket_id;

  if not found or v_party is null then
    raise exception 'Ticket not found' using errcode = 'P0002';
  end if;

  if v_party not in ('staff', 'backend') then
    raise exception 'FORBIDDEN: only school staff can resolve a complaint' using errcode = '42501';
  end if;

  v_user_id := coalesce((select auth.uid()), v_ticket.assigned_to, v_ticket.creator_user_id);

  update public.support_ticket
     set status = 'resolved',
         resolved_at = clock_timestamp(),
         updated_at = clock_timestamp()
   where id = p_ticket_id;

  if p_resolution_note is not null and length(trim(p_resolution_note)) > 0 then
    insert into public.ticket_message (tenant_id, ticket_id, author_id, body, is_internal, created_at)
    values (v_ticket.tenant_id, p_ticket_id, v_user_id, 'Resolution: ' || trim(p_resolution_note), false, clock_timestamp());
  end if;

  return true;
end;
$$;

-- Reopening is for the family that raised it, or the school.
create or replace function public.reopen_ticket(p_ticket_id uuid, p_reason text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ticket record;
  v_party text := app.fn_ticket_party(p_ticket_id);
  v_user_id uuid;
begin
  select * into v_ticket
    from public.support_ticket
   where id = p_ticket_id;

  if not found or v_party is null then
    raise exception 'Ticket not found' using errcode = 'P0002';
  end if;

  v_user_id := coalesce((select auth.uid()), v_ticket.creator_user_id);

  if v_ticket.status not in ('resolved', 'closed') then
    raise exception 'Ticket is already open or in progress';
  end if;

  if v_ticket.resolved_at is not null and v_ticket.resolved_at < clock_timestamp() - interval '7 days' then
    raise exception 'Tickets resolved more than 7 days ago cannot be reopened. Please open a new ticket.';
  end if;

  if p_reason is null or length(trim(p_reason)) = 0 then
    raise exception 'Please state a reason for reopening.' using errcode = '23514';
  end if;

  update public.support_ticket
     set status = 'open',
         resolved_at = null,
         closed_at = null,
         updated_at = clock_timestamp()
   where id = p_ticket_id;

  insert into public.ticket_message (tenant_id, ticket_id, author_id, body, is_internal, created_at)
  values (v_ticket.tenant_id, p_ticket_id, v_user_id, 'Reopened: ' || trim(p_reason), false, clock_timestamp());

  return true;
end;
$$;

revoke all on function public.add_ticket_message(uuid, text, boolean) from public, anon;
revoke all on function public.resolve_ticket(uuid, text) from public, anon;
revoke all on function public.reopen_ticket(uuid, text) from public, anon;
grant execute on function public.add_ticket_message(uuid, text, boolean) to authenticated, service_role;
grant execute on function public.resolve_ticket(uuid, text) to authenticated, service_role;
grant execute on function public.reopen_ticket(uuid, text) to authenticated, service_role;

-- ── 3. the student password change (SEC-12) ───────────────────────────────────────────────────
-- Only a student login can use it, the new password follows the same 10-character rule as every
-- other account, and once the school-issued first password has been replaced, a later change
-- needs the current password.
drop function if exists public.change_student_password(text);

create or replace function public.change_student_password(p_new_password text, p_current_password text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_account record;
  v_current_hash text;
begin
  if v_user_id is null then
    raise exception 'UNAUTHORIZED: User must be signed in' using errcode = '42501';
  end if;

  select spa.id, spa.must_change_password, spa.status into v_account
    from public.student_portal_account spa
   where spa.user_id = v_user_id;

  if not found then
    raise exception 'FORBIDDEN: this is for student logins only' using errcode = '42501';
  end if;
  if v_account.status <> 'active' then
    raise exception 'FORBIDDEN: this student login is not active' using errcode = '42501';
  end if;

  if p_new_password is null or length(p_new_password) < 10 then
    raise exception 'PASSWORD_TOO_SHORT: Password must be at least 10 characters long' using errcode = '23514';
  end if;

  select u.encrypted_password into v_current_hash from auth.users u where u.id = v_user_id;

  if not v_account.must_change_password then
    if p_current_password is null
       or v_current_hash is null
       or v_current_hash <> extensions.crypt(p_current_password, v_current_hash) then
      raise exception 'CURRENT_PASSWORD_WRONG: Enter your current password to set a new one' using errcode = '28P01';
    end if;
  end if;

  if v_current_hash is not null and v_current_hash = extensions.crypt(p_new_password, v_current_hash) then
    raise exception 'PASSWORD_UNCHANGED: Choose a password different from the current one' using errcode = '23514';
  end if;

  update auth.users
     set encrypted_password = extensions.crypt(p_new_password, extensions.gen_salt('bf')),
         updated_at = clock_timestamp()
   where id = v_user_id;

  update public.student_portal_account
     set must_change_password = false,
         initial_password = null,
         updated_at = clock_timestamp()
   where user_id = v_user_id;

  return true;
end;
$$;

revoke all on function public.change_student_password(text, text) from public, anon;
grant execute on function public.change_student_password(text, text) to authenticated, service_role;

-- ── 4. inbound SMS (SEC-09) ───────────────────────────────────────────────────────────────────
-- A reply from a parent arrives through the provider's webhook, which uses the service key and is
-- not subject to these policies. The only other writer is the "simulate a reply" tool on the
-- opt-outs screen, for the same people who can read the table, and only for their own school.
drop policy if exists inbound_sms_insert on public.inbound_sms;
create policy inbound_sms_staff_insert on public.inbound_sms
  for insert to authenticated
  with check (
    tenant_id = (select app.auth_tenant_id())
    and (select app.auth_role()) in ('super_admin', 'owner', 'principal', 'admin', 'coordinator')
  );

revoke all on public.inbound_sms from anon;
revoke update, delete, truncate, references, trigger on public.inbound_sms from authenticated;

-- ── 5. campus_class_level and staff_department are staff tables (SEC-16) ──────────────────────
-- Neither is on app.fn_portal_tables(), so each gets the same refusal as every other staff table.
drop policy if exists portal_roles_blocked on public.campus_class_level;
create policy portal_roles_blocked on public.campus_class_level
  as restrictive
  for all to authenticated
  using ((select app.auth_role()) <> all (array['parent', 'student']))
  with check ((select app.auth_role()) <> all (array['parent', 'student']));

drop policy if exists portal_roles_blocked on public.staff_department;
create policy portal_roles_blocked on public.staff_department
  as restrictive
  for all to authenticated
  using ((select app.auth_role()) <> all (array['parent', 'student']))
  with check ((select app.auth_role()) <> all (array['parent', 'student']));

-- ── 6. guardian activation without public sign-up (SEC-13) ────────────────────────────────────
-- Public sign-up is switched off (supabase/config.toml here, and the hosted auth settings), so a
-- stranger holding the public key can no longer register and receive a signed-in session. The
-- activation page now creates the invited guardian's login itself, with the service key.
--
-- One case needs help from the database: a guardian who asked for a code under the old flow and
-- never entered it has a half-made login whose number is not verified, and the auth service
-- treats a request for a new code as a fresh sign-up and refuses it. This marks that login's
-- number as verified, only for the number on a valid, unused invite. Typing the code sent to the
-- number is still what signs the guardian in.
create or replace function public.prepare_invited_guardian_login(p_token text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text;
  v_count integer;
begin
  select g.phone_e164 into v_phone
    from public.guardian_invite i
    join public.guardian g on g.id = i.guardian_id
   where i.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
     and i.consumed_at is null
     and i.expires_at > now()
     and g.auth_user_id is null;

  if v_phone is null then
    return false;
  end if;

  update auth.users u
     set phone_confirmed_at = clock_timestamp(),
         updated_at = clock_timestamp()
   where u.phone = ltrim(v_phone, '+')
     and u.phone_confirmed_at is null;

  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

revoke all on function public.prepare_invited_guardian_login(text) from public, anon, authenticated;
grant execute on function public.prepare_invited_guardian_login(text) to service_role;
