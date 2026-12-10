-- Audit step 2.24: sign-in hardening.
--
--   SEC-11   Ten wrong passwords lock an account for 15 minutes, but only when they are typed into
--            the app's own sign-in form. Twelve wrong passwords sent straight to the sign-in service
--            were never counted, and the right one then signed in.
--   AUTH-06  Nobody could add a second step to their sign-in, whatever they could reach.
--
-- The sign-in service (Supabase Auth) can call a database function at three moments: when it has
-- checked a password, when it has checked a second-step code, and when it writes a token. This file
-- gives it one function for each. supabase/config.toml switches them on for the local stack; on the
-- hosted project the first two are switched on in the dashboard (Authentication, Hooks) and need a
-- plan that offers them. See docs/sign-in-security.md.

-- ═══════════════════════════════════════════════════════════════════════════════════════════════
-- 1. SEC-11: the lockout ledger is kept by the sign-in service itself
-- ═══════════════════════════════════════════════════════════════════════════════════════════════

-- Who wrote the row: the app's sign-in form ('app') or the sign-in service ('auth').
alter table public.login_attempt add column if not exists source text not null default 'app';
alter table public.login_attempt drop constraint if exists login_attempt_source_check;
alter table public.login_attempt add constraint login_attempt_source_check check (source in ('app', 'auth'));

-- The app's form records every attempt after it has asked the sign-in service. When the service
-- keeps the ledger itself it has already written that attempt a moment earlier, so the app's copy
-- is dropped: otherwise each wrong password would count twice and five would lock the account.
create or replace function public.register_login_attempt(p_identifier text, p_succeeded boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
      from public.login_attempt a
     where a.identifier = lower(p_identifier)
       and a.source = 'auth'
       and a.succeeded = p_succeeded
       and a.created_at > now() - interval '10 seconds'
  ) then
    return;
  end if;
  insert into public.login_attempt (identifier, succeeded) values (lower(p_identifier), p_succeeded);
end;
$$;

revoke execute on function public.register_login_attempt(text, boolean) from public, anon, authenticated;
grant execute on function public.register_login_attempt(text, boolean) to service_role;

-- One rule for both hooks. While the identifier is locked the attempt is refused whether it was
-- right or wrong, and with the same answer, so a locked account tells a guesser nothing. Nothing is
-- written while it is locked, which is also what the app's form does: the lock ends 15 minutes
-- after the failures that caused it, not 15 minutes after the last knock on the door.
-- Returns true when the attempt may go ahead.
create or replace function app.fn_count_sign_in_attempt(p_identifier text, p_valid boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_identifier is null or p_identifier = '' then
    return true;
  end if;
  if public.is_login_locked(p_identifier) then
    return false;
  end if;
  insert into public.login_attempt (identifier, succeeded, source)
  values (lower(p_identifier), coalesce(p_valid, false), 'auth');
  return true;
end;
$$;

revoke execute on function app.fn_count_sign_in_attempt(text, boolean) from public, anon, authenticated;

-- Called by the sign-in service each time it has compared a password, right or wrong. The ledger is
-- keyed by the account's email address, the same key the app's form uses, so attempts made through
-- the form and attempts sent straight to the service add up to one count.
create or replace function public.hook_password_verification_attempt(event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_identifier text;
begin
  select lower(u.email) into v_identifier
    from auth.users u
   where u.id = nullif(event ->> 'user_id', '')::uuid;
  if app.fn_count_sign_in_attempt(v_identifier, (event ->> 'valid')::boolean) then
    return jsonb_build_object('decision', 'continue');
  end if;
  -- Refused, but sessions the person already has elsewhere are left alone: otherwise anyone who
  -- knows an email address could sign its owner out of everything by guessing ten times.
  return jsonb_build_object(
    'decision', 'reject',
    'message', 'Too many failed attempts. Try again in 15 minutes.',
    'should_logout_user', false
  );
exception
  when others then
    -- Bookkeeping must never be the reason nobody can sign in.
    return jsonb_build_object('decision', 'continue');
end;
$$;

revoke execute on function public.hook_password_verification_attempt(jsonb) from public, anon, authenticated;
grant execute on function public.hook_password_verification_attempt(jsonb) to supabase_auth_admin;

-- The same for the second step: ten wrong codes in 15 minutes lock the second step for that account.
-- Its ledger key is 'two-step:<user id>', which lib/auth/two-step.ts uses as well.
create or replace function public.hook_mfa_verification_attempt(event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := nullif(event ->> 'user_id', '')::uuid;
begin
  if v_user is null or app.fn_count_sign_in_attempt('two-step:' || v_user::text, (event ->> 'valid')::boolean) then
    return jsonb_build_object('decision', 'continue');
  end if;
  -- An error, not 'reject': for this hook 'reject' also signs the person out of every session they
  -- have, which would let someone who knows only the password sign the real owner out at will.
  return jsonb_build_object('error', jsonb_build_object(
    'http_code', 429,
    'message', 'Too many wrong codes. Try again in 15 minutes.'
  ));
exception
  when others then
    return jsonb_build_object('decision', 'continue');
end;
$$;

revoke execute on function public.hook_mfa_verification_attempt(jsonb) from public, anon, authenticated;
grant execute on function public.hook_mfa_verification_attempt(jsonb) to supabase_auth_admin;

-- ═══════════════════════════════════════════════════════════════════════════════════════════════
-- 2. AUTH-06: two-step sign-in
-- ═══════════════════════════════════════════════════════════════════════════════════════════════
-- Anyone on staff can add an authenticator app to their own account (the app's Profile page). From
-- then on a password alone opens nothing: the sign-in service marks such a session "first step
-- only", and until the code has been typed the database treats it as belonging to no school, the
-- same way it treats a session that still has a temporary password.
--
-- A school can also require the second step from the people who run it or handle its money and
-- staff records. The platform team can require it from platform admins. Both are off until someone
-- turns them on; a person it is required from is taken to the set-up screen at their next sign-in.

-- The roles a school's requirement covers. lib/auth/two-step.ts mirrors this list for the screen.
create or replace function app.two_step_roles()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['super_admin', 'owner', 'principal', 'accountant', 'hr_manager']::text[];
$$;

revoke execute on function app.two_step_roles() from public, anon;
grant execute on function app.two_step_roles() to authenticated, service_role, supabase_auth_admin;

-- Is a second step required of this person, whether or not they have set one up? Yes when their
-- school requires it of their role, or when the platform requires it of platform admins.
create or replace function app.fn_two_step_required(p_user uuid, p_role text, p_tenant uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (p_tenant is not null
          and p_role = any (app.two_step_roles())
          and exists (
            select 1
              from public.tenant_setting s
             where s.tenant_id = p_tenant
               and s.key = 'security.two_step_required'
               and s.value = to_jsonb(true)
          ))
      or (coalesce((select s.enabled from app.platform_switch s where s.name = 'two_step_platform'), false)
          and exists (select 1 from public.platform_admin pa where pa.user_id = p_user));
$$;

revoke execute on function app.fn_two_step_required(uuid, text, uuid) from public, anon, authenticated;
grant execute on function app.fn_two_step_required(uuid, text, uuid) to service_role;

-- Should this person's session carry a second step? Yes when they have set one up, or when one is
-- required of them.
create or replace function app.fn_two_step_expected(p_user uuid, p_role text, p_tenant uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from auth.mfa_factors f where f.user_id = p_user and f.status = 'verified')
      or app.fn_two_step_required(p_user, p_role, p_tenant);
$$;

revoke execute on function app.fn_two_step_expected(uuid, text, uuid) from public, anon, authenticated;
grant execute on function app.fn_two_step_expected(uuid, text, uuid) to service_role;

-- The token: the sign-in service says how far the session has got (claims.aal is 'aal2' once a code
-- has been accepted). When a second step is expected and has not happened, the token says so.
create or replace function public.custom_access_token_hook(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_event  jsonb := public.custom_access_token_base(event);
  v_tenant uuid;
begin
  if v_event ? 'error' then
    return v_event;
  end if;

  v_tenant := nullif(v_event #>> '{claims,tenant_id}', '')::uuid;
  if v_tenant is not null
     and not exists (select 1 from public.tenant t where t.id = v_tenant and t.status = 'active' and t.deleted_at is null) then
    v_event := jsonb_set(v_event, '{claims}',
      ((v_event -> 'claims') - 'campus_ids' - 'academic_session_id' - 'role_id' - 'imp' - 'student_id')
        || jsonb_build_object('tenant_id', null, 'app_role', 'none', 'cv', 0));
    v_tenant := null;
  end if;

  if coalesce(v_event #>> '{claims,aal}', 'aal1') <> 'aal2'
     and app.fn_two_step_expected(
           nullif(event ->> 'user_id', '')::uuid,
           coalesce(v_event #>> '{claims,app_role}', 'none'),
           v_tenant) then
    v_event := jsonb_set(v_event, '{claims,two_step_pending}', 'true'::jsonb);
  else
    v_event := v_event #- '{claims,two_step_pending}';
  end if;

  return v_event;
exception
  when others then
    return jsonb_build_object('error', jsonb_build_object('http_code', 500, 'message', 'AUTH_CLAIMS_UNAVAILABLE'));
end;
$$;

grant execute on function public.custom_access_token_hook(jsonb) to supabase_auth_admin;
revoke execute on function public.custom_access_token_hook(jsonb) from authenticated, anon, public;

create or replace function app.two_step_pending()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(app.jwt() ->> 'two_step_pending', '') = 'true';
$$;

revoke execute on function app.two_step_pending() from public, anon;
grant execute on function app.two_step_pending() to authenticated, service_role;

-- A session that has signed in but may not act yet: a temporary password still to be replaced, or a
-- second step still to be taken.
create or replace function app.sign_in_incomplete()
returns boolean
language sql
stable
set search_path = ''
as $$
  select app.password_change_pending() or app.two_step_pending();
$$;

revoke execute on function app.sign_in_incomplete() from public, anon;
grant execute on function app.sign_in_incomplete() to authenticated, service_role;

create or replace function app.auth_tenant_id()
returns uuid
language sql
stable
as $$
  select nullif(app.jwt() ->> 'tenant_id', '')::uuid
   where app.assert_claims_fresh()
     and app.assert_impersonation_live()
     and not app.sign_in_incomplete();
$$;

create or replace function app.auth_role()
returns text
language sql
stable
as $$
  select case
           when app.sign_in_incomplete() then 'none'
           else coalesce(app.jwt() ->> 'app_role', 'none')
         end;
$$;

create or replace function app.auth_guardian_student_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select array_agg(sg.student_id)
       from public.guardian g
       join public.student_guardian sg on sg.guardian_id = g.id and sg.to_date is null and sg.portal_access
      where g.auth_user_id = (select auth.uid())
        and not app.sign_in_incomplete()),
    '{}'::uuid[]
  );
$$;

create or replace function public.my_student_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select student_id
    from public.student_portal_account
   where user_id = auth.uid()
     and status = 'active'
     and not must_change_password
     and not app.two_step_pending()
   limit 1;
$$;

-- The platform console checked the platform_admin table and nothing else, so a platform admin on a
-- temporary password, or one step into a two-step sign-in, already had every platform power.
create or replace function app.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not app.sign_in_incomplete()
     and exists (select 1 from public.platform_admin where user_id = (select auth.uid()));
$$;

revoke execute on function app.is_platform_admin() from public, anon;
grant execute on function app.is_platform_admin() to authenticated;

-- ── the school's requirement ────────────────────────────────────────────────────────────────────

create or replace function public.set_two_step_required(p_required boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.auth_tenant_id();
  v_before jsonb;
begin
  if v_tenant is null or app.auth_role() not in ('owner', 'super_admin') then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'only the owner can change sign-in rules';
  end if;
  select ts.value into v_before from public.tenant_setting ts
   where ts.tenant_id = v_tenant and ts.key = 'security.two_step_required';
  insert into public.tenant_setting (tenant_id, key, value)
  values (v_tenant, 'security.two_step_required', to_jsonb(coalesce(p_required, false)))
  on conflict (tenant_id, key) do update set value = excluded.value;
  -- A change to who must use a second step is exactly what an owner will want to trace later.
  insert into public.audit_log (tenant_id, actor_user_id, actor_role, action, table_name, before, after)
  values (v_tenant, (select auth.uid()), app.auth_role()::public.app_role, 'update', 'tenant_setting',
          jsonb_build_object('security.two_step_required', coalesce(v_before, 'false'::jsonb)),
          jsonb_build_object('security.two_step_required', coalesce(p_required, false)));
  return coalesce(p_required, false);
end;
$$;

revoke execute on function public.set_two_step_required(boolean) from public, anon;
grant execute on function public.set_two_step_required(boolean) to authenticated, service_role;

-- ── the platform's requirement ──────────────────────────────────────────────────────────────────
-- Set with the service key only, like the test switch: select public.set_platform_two_step(true);

create or replace function public.set_platform_two_step(p_required boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.fn_is_backend_session() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  insert into app.platform_switch (name, enabled) values ('two_step_platform', coalesce(p_required, false))
  on conflict (name) do update set enabled = excluded.enabled, updated_at = now();
  return coalesce(p_required, false);
end;
$$;

revoke execute on function public.set_platform_two_step(boolean) from public, anon, authenticated;
grant execute on function public.set_platform_two_step(boolean) to service_role;

-- ── what the screens ask ────────────────────────────────────────────────────────────────────────

-- Is a second step required of the person signed in? Read from the token as issued, not through
-- app.auth_role(): the set-up screen asks this while the session is still one step in, when the
-- database answers every other question with "nobody".
create or replace function public.my_two_step_required()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
     and app.fn_two_step_required(
           auth.uid(),
           coalesce(app.jwt() ->> 'app_role', 'none'),
           nullif(app.jwt() ->> 'tenant_id', '')::uuid);
$$;

revoke execute on function public.my_two_step_required() from public, anon;
grant execute on function public.my_two_step_required() to authenticated, service_role;

-- Who in the school has two-step sign-in on, for the people who manage its accounts.
create or replace function public.list_two_step_status()
returns table (user_id uuid, enabled boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.auth_tenant_id();
begin
  if v_tenant is null or app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return query
    select u.user_id,
           exists (select 1 from auth.mfa_factors f where f.user_id = u.user_id and f.status = 'verified')
      from public.app_user u
     where u.tenant_id = v_tenant;
end;
$$;

revoke execute on function public.list_two_step_status() from public, anon;
grant execute on function public.list_two_step_status() to authenticated, service_role;

-- ── resetting a person's two-step sign-in ───────────────────────────────────────────────────────
-- For someone who has lost the phone their authenticator app was on. The removal itself is done by
-- the sign-in service (the app asks it, with the service key); this is the gate and the record. The
-- same people who may reset that person's password may do it: user_account_kind() refuses everyone
-- else, anyone acting on their own account, and anyone ranked at or above the caller.

create or replace function public.note_two_step_reset(p_user_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind text := public.user_account_kind(p_user_id);
begin
  if v_kind <> 'staff' then
    raise exception 'NOT_SUPPORTED' using errcode = '22023', hint = 'Two-step sign-in is for staff accounts.';
  end if;
  insert into public.audit_log (tenant_id, actor_user_id, actor_role, action, table_name, row_id, after)
  values (app.auth_tenant_id(), (select auth.uid()), app.auth_role()::public.app_role, 'update', 'app_user', p_user_id,
          jsonb_build_object('two_step_reset', true));
  return v_kind;
end;
$$;

revoke execute on function public.note_two_step_reset(uuid) from public, anon;
grant execute on function public.note_two_step_reset(uuid) to authenticated;
