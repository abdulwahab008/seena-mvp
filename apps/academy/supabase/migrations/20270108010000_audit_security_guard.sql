-- Audit step 2.23: one way to say "who may", and nothing open by default.
--
-- Five findings, one cause: a rule that lived in the screen, in a role's name or in a default, and not
-- in the place that enforces it.
--
--   AUTH-14  A school's own "Super Admin" could change the plan and the modules of any school.
--   AUTH-09  HR could note "Owner" as the role a staff record's future login will get.
--   AUTH-07  A temporary password had to be changed before any page opened, but the database went on
--            answering it for as long as nobody changed it.
--   AUTH-05  The simulators (a made-up delivery receipt, a made-up reply from a parent) were hidden on
--            a real server, and still worked for anyone who called them directly.
--   SEC-15   The anonymous role held grants on every table and could run a list of privileged
--            functions; row rules were the only thing in the way.
--
-- supabase/tests/database/audit_security_guard.test.sql fails when a later migration opens any of this
-- again (a new table anon can touch, a new privileged function with no check in it).

-- ═══════════════════════════════════════════════════════════════════════════════════════════════
-- 1. AUTH-14: plans and modules belong to the platform team
-- ═══════════════════════════════════════════════════════════════════════════════════════════════
-- 'super_admin' is a role inside one school (Staff offers it as "Super Admin (every campus)"), so an
-- owner can hand it out. The people who run the platform are the rows of public.platform_admin, and
-- app.assert_platform_admin() is the check every platform function already uses.

create or replace function public.set_tenant_feature(
  p_tenant_id uuid,
  p_code      text,
  p_enabled   boolean default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.assert_platform_admin();

  if not exists (select 1 from public.feature_flag where code = p_code) then
    raise exception 'FEATURE_UNKNOWN' using errcode = '23503', detail = p_code;
  end if;

  if not exists (select 1 from public.tenant where id = p_tenant_id) then
    raise exception 'TENANT_NOT_FOUND' using errcode = '23503';
  end if;

  -- p_enabled null clears the override and lets the plan default take over again. Either way the
  -- module's data is never touched.
  if p_enabled is null then
    delete from public.tenant_feature_override
     where tenant_id = p_tenant_id and feature_code = p_code;
    return;
  end if;

  insert into public.tenant_feature_override (tenant_id, feature_code, enabled, set_by, set_at)
  values (p_tenant_id, p_code, p_enabled, (select auth.uid()), now())
  on conflict (tenant_id, feature_code)
    do update set enabled = excluded.enabled, set_by = excluded.set_by, set_at = excluded.set_at;
end;
$$;

create or replace function public.set_tenant_plan(p_tenant_id uuid, p_plan_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.assert_platform_admin();

  if not exists (select 1 from public.plan where code = p_plan_code) then
    raise exception 'PLAN_UNKNOWN' using errcode = '23503', detail = p_plan_code;
  end if;

  if not exists (select 1 from public.tenant where id = p_tenant_id) then
    raise exception 'TENANT_NOT_FOUND' using errcode = '23503';
  end if;

  update public.tenant_subscription
     set valid_to = current_date
   where tenant_id = p_tenant_id and valid_to is null;

  insert into public.tenant_subscription (tenant_id, plan_code)
  values (p_tenant_id, p_plan_code);
end;
$$;

revoke execute on function public.set_tenant_feature(uuid, text, boolean) from public, anon;
revoke execute on function public.set_tenant_plan(uuid, text) from public, anon;
grant execute on function public.set_tenant_feature(uuid, text, boolean) to authenticated;
grant execute on function public.set_tenant_plan(uuid, text) to authenticated;

-- A school reads its own modules; only the platform team can point this at another school.
create or replace function public.resolved_features(p_tenant_id uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with target as (
    select case
             when p_tenant_id is null then app.auth_tenant_id()
             when p_tenant_id = app.auth_tenant_id() then p_tenant_id
             when app.is_platform_admin() then p_tenant_id
             else null
           end as tenant_id
  )
  select coalesce(
    jsonb_object_agg(f.code, app.feature_enabled_for(t.tenant_id, f.code)),
    '{}'::jsonb
  )
    from public.feature_flag f cross join target t
   where t.tenant_id is not null;
$$;

revoke execute on function public.resolved_features(uuid) from public, anon;
grant execute on function public.resolved_features(uuid) to authenticated;

drop policy if exists tenant_subscription_scope on public.tenant_subscription;
create policy tenant_subscription_scope on public.tenant_subscription
  for select to authenticated
  using (tenant_id = (select app.auth_tenant_id()) or (select app.is_platform_admin()));

drop policy if exists tenant_feature_override_scope on public.tenant_feature_override;
create policy tenant_feature_override_scope on public.tenant_feature_override
  for select to authenticated
  using (tenant_id = (select app.auth_tenant_id()) or (select app.is_platform_admin()));

-- ═══════════════════════════════════════════════════════════════════════════════════════════════
-- 2. AUTH-09: the role noted on a staff record follows the same ceiling as a role handed out
-- ═══════════════════════════════════════════════════════════════════════════════════════════════
-- staff.login_role is the role a record's login will get. create_staff_login() takes it from the
-- record, so whoever writes it is choosing the role: HR could note "Owner", and the owner who later
-- pressed "Create login" made a second owner without picking that role.
--
-- The rule: anyone who may register staff may note an ordinary staff role. A role that runs the school
-- (Principal, Owner, Super Admin) can be noted only by someone who could hand it out themselves
-- (app.fn_can_grant_role), which HR never can.

create or replace function app.fn_can_preset_login_role(p_actor text, p_target text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when p_target is null then true
    when p_target in ('parent', 'student', 'none') then false
    when p_actor in ('parent', 'student', 'none') then false
    when app.fn_can_grant_role(p_actor, p_target) then true
    else app.fn_role_rank(p_target) <= 1
  end;
$$;

revoke execute on function app.fn_can_preset_login_role(text, text) from public, anon;
grant execute on function app.fn_can_preset_login_role(text, text) to authenticated, service_role;

create or replace function app.assert_can_preset_login_role(p_role public.app_role)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if not app.fn_can_preset_login_role(app.auth_role(), p_role::text) then
    raise exception 'FORBIDDEN' using errcode = '42501', detail = 'your role cannot grant that role';
  end if;
end;
$$;

revoke execute on function app.assert_can_preset_login_role(public.app_role) from public, anon;
grant execute on function app.assert_can_preset_login_role(public.app_role) to authenticated, service_role;

create or replace function public.set_staff_login_role(p_staff_id uuid, p_role public.app_role)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'hr_manager') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_role::text in ('parent', 'student') then
    raise exception 'ROLE_INVALID' using errcode = '22023';
  end if;
  perform app.assert_can_preset_login_role(p_role);
  update public.staff set login_role = p_role
   where id = p_staff_id and tenant_id = app.auth_tenant_id() and user_id is null;
  if not found then
    raise exception 'STAFF_NOT_FOUND' using errcode = 'P0002';
  end if;
end;
$$;

create or replace function public.set_staff_role(p_staff_id uuid, p_role public.app_role)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_staff public.staff := app.fn_assert_staff_manager(p_staff_id, array['super_admin', 'owner', 'principal', 'hr_manager']);
begin
  if p_role::text in ('parent', 'student') then
    raise exception 'ROLE_INVALID' using errcode = '22023';
  end if;
  if v_staff.user_id is not null then
    -- Someone who signs in: the same rule as User Accounts on who may grant what.
    perform public.set_user_account_role(v_staff.user_id, p_role);
  else
    perform app.assert_can_preset_login_role(p_role);
  end if;
  update public.staff set login_role = p_role where id = p_staff_id;
end;
$$;

-- register_staff_member as in 20261204000300, with the ceiling on the role it notes. With an email
-- the invitation already checks it (invite_user); without one, nothing did.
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
  v_result    jsonb;
  v_staff_id  uuid;
  v_email     public.citext := nullif(trim(coalesce(p_email::text, '')), '')::public.citext;
  v_user      record;
  v_invite_id uuid;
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
    else
      v_invite_id := public.invite_user(v_email, p_role, array[p_campus_id]);
      update public.tenant_invitation set staff_id = v_staff_id where id = v_invite_id;
    end if;
  end if;

  return v_result || jsonb_build_object('invitation_id', v_invite_id);
end;
$$;

-- A note of "Owner" or "Super Admin" on a record with no login and no invitation waiting could have
-- been written by anyone who registers staff. It goes back to "Role not set"; whoever creates the
-- login picks the role again, and that choice is checked.
update public.staff s
   set login_role = null
 where s.user_id is null
   and s.login_role in ('owner', 'super_admin')
   and not exists (
     select 1 from public.tenant_invitation i where i.staff_id = s.id and i.accepted_at is null
   );

-- ═══════════════════════════════════════════════════════════════════════════════════════════════
-- 3. AUTH-07: a temporary password opens nothing but the screen that changes it
-- ═══════════════════════════════════════════════════════════════════════════════════════════════
-- An account given a temporary password carries app_metadata.must_change_password = true (set with
-- the service key, so the account cannot clear it). middleware.ts sent such a session to
-- /change-password, which covers pages. The token itself still carried the school and the role, so
-- the same session could read and write through the API for as long as the password stayed.
--
-- Every row rule and every privileged function asks app.auth_tenant_id() and app.auth_role() who is
-- calling. While the change is pending they answer "nobody": no school, role 'none'. Choosing a
-- password clears the flag and the next token answers normally (app/change-password/actions.ts
-- refreshes the session straight away).

create or replace function app.password_change_pending()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(app.jwt() -> 'app_metadata' ->> 'must_change_password', '') = 'true';
$$;

revoke execute on function app.password_change_pending() from public, anon;
grant execute on function app.password_change_pending() to authenticated, service_role;

create or replace function app.auth_tenant_id()
returns uuid
language sql
stable
as $$
  select nullif(app.jwt() ->> 'tenant_id', '')::uuid
   where app.assert_claims_fresh()
     and app.assert_impersonation_live()
     and not app.password_change_pending();
$$;

create or replace function app.auth_role()
returns text
language sql
stable
as $$
  select case
           when app.password_change_pending() then 'none'
           else coalesce(app.jwt() ->> 'app_role', 'none')
         end;
$$;

-- A parent's rows are found through the account, not the school claim, so the same answer here.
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
        and not app.password_change_pending()),
    '{}'::uuid[]
  );
$$;

-- A student's flag lives on the portal account (the student screen has its own password form), so it
-- is read from there: no rows until the first password has been replaced.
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
   limit 1;
$$;

-- ═══════════════════════════════════════════════════════════════════════════════════════════════
-- 4. AUTH-05: receipts and replies come from the provider, not from a signed-in user
-- ═══════════════════════════════════════════════════════════════════════════════════════════════
-- A delivery receipt, a reply from a parent and a template's approval all arrive from the provider:
-- the webhooks and the scheduled jobs, which have no school session. The same functions also answered
-- a signed-in member of staff, because the test screens call them that way. On a real server that
-- meant a message that failed could be marked "delivered", and a parent could be opted out by a
-- "STOP" they never sent, with nothing in the record to tell the difference.
--
-- One switch, off unless someone turns it on with the service key. The browser tests turn it on
-- (e2e/global-setup.ts); a real server never does.

create table if not exists app.platform_switch (
  name       text primary key,
  enabled    boolean not null default false,
  updated_at timestamptz not null default now()
);
revoke all on app.platform_switch from public, anon, authenticated;

create or replace function app.test_tools_on()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select s.enabled from app.platform_switch s where s.name = 'test_tools'), false);
$$;

revoke execute on function app.test_tools_on() from public, anon;
grant execute on function app.test_tools_on() to authenticated, service_role;

create or replace function public.set_test_tools(p_enabled boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.fn_is_backend_session() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  insert into app.platform_switch (name, enabled) values ('test_tools', coalesce(p_enabled, false))
  on conflict (name) do update set enabled = excluded.enabled, updated_at = now();
  return coalesce(p_enabled, false);
end;
$$;

revoke execute on function public.set_test_tools(boolean) from public, anon, authenticated;
grant execute on function public.set_test_tools(boolean) to service_role;

create or replace function public.test_tools_enabled()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select app.test_tools_on(); $$;

revoke execute on function public.test_tools_enabled() from public, anon;
grant execute on function public.test_tools_enabled() to authenticated, service_role;

-- The provider (no school session) always passes. A signed-in user passes only on a test server.
create or replace function app.assert_provider_or_test_tools()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if app.fn_is_backend_session() or app.test_tools_on() then
    return;
  end if;
  raise exception 'TEST_TOOLS_OFF'
    using errcode = '42501',
          hint = 'Receipts, replies and template approvals come from the provider. The simulators work on a test server only.';
end;
$$;

revoke execute on function app.assert_provider_or_test_tools() from public, anon;
grant execute on function app.assert_provider_or_test_tools() to authenticated, service_role;

-- Each function keeps its body under a new name that only the database itself can call, and the name
-- the app and the webhooks use becomes the check followed by the original. A later migration that
-- changes one of these must change the *_unchecked function, or it removes the check (the guard test
-- looks for it).

alter function public.apply_receipt(uuid, text, text, jsonb) rename to apply_receipt_attempt_unchecked;
revoke execute on function public.apply_receipt_attempt_unchecked(uuid, text, text, jsonb) from public, anon, authenticated;

create function public.apply_receipt(
  p_attempt_id uuid, p_receipt_status text, p_error_code text default null, p_raw_response jsonb default null
)
returns public.attempt_status
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.assert_provider_or_test_tools();
  return public.apply_receipt_attempt_unchecked(p_attempt_id, p_receipt_status, p_error_code, p_raw_response);
end;
$$;

alter function public.apply_receipt(text, jsonb, uuid) rename to apply_receipt_provider_unchecked;
revoke execute on function public.apply_receipt_provider_unchecked(text, jsonb, uuid) from public, anon, authenticated;

create function public.apply_receipt(p_provider text, p_payload jsonb, p_tenant_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.assert_provider_or_test_tools();
  return public.apply_receipt_provider_unchecked(p_provider, p_payload, p_tenant_id);
end;
$$;

alter function public.process_wa_inbound_message(uuid, text, text, text, timestamptz) rename to process_wa_inbound_message_unchecked;
revoke execute on function public.process_wa_inbound_message_unchecked(uuid, text, text, text, timestamptz) from public, anon, authenticated;

create function public.process_wa_inbound_message(
  p_tenant_id uuid, p_msisdn text, p_body text default null, p_wam_id text default null, p_received_at timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.assert_provider_or_test_tools();
  return public.process_wa_inbound_message_unchecked(p_tenant_id, p_msisdn, p_body, p_wam_id, p_received_at);
end;
$$;

alter function public.sync_wa_template_status(uuid, public.wa_template_status, text) rename to sync_wa_template_status_unchecked;
revoke execute on function public.sync_wa_template_status_unchecked(uuid, public.wa_template_status, text) from public, anon, authenticated;

create function public.sync_wa_template_status(
  p_template_id uuid, p_new_status public.wa_template_status, p_rejection_reason text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.assert_provider_or_test_tools();
  perform public.sync_wa_template_status_unchecked(p_template_id, p_new_status, p_rejection_reason);
end;
$$;

revoke execute on function public.apply_receipt(uuid, text, text, jsonb) from public, anon;
revoke execute on function public.apply_receipt(text, jsonb, uuid) from public, anon;
revoke execute on function public.process_wa_inbound_message(uuid, text, text, text, timestamptz) from public, anon;
revoke execute on function public.sync_wa_template_status(uuid, public.wa_template_status, text) from public, anon;
grant execute on function public.apply_receipt(uuid, text, text, jsonb) to authenticated, service_role;
grant execute on function public.apply_receipt(text, jsonb, uuid) to authenticated, service_role;
grant execute on function public.process_wa_inbound_message(uuid, text, text, text, timestamptz) to authenticated, service_role;
grant execute on function public.sync_wa_template_status(uuid, public.wa_template_status, text) to authenticated, service_role;
grant execute on function public.apply_receipt_attempt_unchecked(uuid, text, text, jsonb) to service_role;
grant execute on function public.apply_receipt_provider_unchecked(text, jsonb, uuid) to service_role;
grant execute on function public.process_wa_inbound_message_unchecked(uuid, text, text, text, timestamptz) to service_role;
grant execute on function public.sync_wa_template_status_unchecked(uuid, public.wa_template_status, text) to service_role;

-- A parent's reply by SMS: the provider's webhook writes it with the service key. The only signed-in
-- writer was the "simulate a reply" tool.
drop policy if exists inbound_sms_staff_insert on public.inbound_sms;
create policy inbound_sms_staff_insert on public.inbound_sms
  for insert to authenticated
  with check (
    tenant_id = (select app.auth_tenant_id())
    and (select app.auth_role()) in ('super_admin', 'owner', 'principal', 'admin', 'coordinator')
    and (select app.test_tools_on())
  );

-- ═══════════════════════════════════════════════════════════════════════════════════════════════
-- 5. SEC-15: the anonymous role starts with nothing
-- ═══════════════════════════════════════════════════════════════════════════════════════════════
-- Every table created in public was granted to anon by default, so one table created without row
-- security, or one policy written "to public", would have been readable from the login page. No page
-- reads a table while signed out: the public pages (apply, accept an invitation, activate a parent
-- account, sign in, reset a password, register a school) each call one function written for them.

-- 5a. Tables, views and sequences: nothing for anon, now and for anything created later.
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;

alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke all on sequences from anon;
alter default privileges for role postgres in schema public revoke execute on functions from anon;

-- 5b. A new function is still runnable by everyone until its migration says otherwise: that is how
--     Postgres starts every function, and taking it away for the whole database also takes it from
--     helpers that tests and scripts create for themselves. So the habit stays (each migration ends
--     its functions with "revoke execute ... from public, anon"), and the guard test at
--     supabase/tests/database/audit_security_guard.test.sql fails when one is missed.

-- 5c. The functions that already exist. These are the ones a signed-out visitor needs; each is its own
--     gate (a token only its holder knows, or a rate limit):
--       fn_public_school_info, submit_public_enquiry      the public admissions form
--       get_invitation_preview                            accepting a staff invitation
--       get_guardian_invite_preview, request_claim_manual_review   activating a parent account
--       is_login_locked, is_otp_locked, issue_otp         signing in
--       classify_password_reset_token                     resetting a password
--       submit_school_registration                        asking to join
--       health_ping                                       the uptime check
--       normalize_pk_phone                                the phone-number format (text in, text out)
--       verify_certificate                                checking a certificate: needs its token, and
--                                                         answers with the masked name only
--     Everything else of ours in public stops answering anon.
do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as sig,
           has_function_privilege('authenticated', p.oid, 'execute') as signed_in,
           has_function_privilege('service_role', p.oid, 'execute') as service
      from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      join pg_catalog.pg_language l on l.oid = p.prolang
     where n.nspname = 'public'
       and l.lanname in ('sql', 'plpgsql')
       and not exists (select 1 from pg_catalog.pg_depend d where d.objid = p.oid and d.deptype = 'e')
       and has_function_privilege('anon', p.oid, 'execute')
       and p.proname not in (
         'fn_public_school_info', 'submit_public_enquiry', 'get_invitation_preview',
         'get_guardian_invite_preview', 'request_claim_manual_review', 'is_login_locked', 'is_otp_locked',
         'issue_otp', 'classify_password_reset_token', 'submit_school_registration', 'health_ping',
         'normalize_pk_phone', 'verify_certificate'
       )
  loop
    execute format('revoke execute on function %s from public, anon', r.sig);
    -- Whoever could run it through "everyone" keeps it by name.
    if r.signed_in then
      execute format('grant execute on function %s to authenticated', r.sig);
    end if;
    if r.service then
      execute format('grant execute on function %s to service_role', r.sig);
    end if;
  end loop;
end $$;

-- 5d. Lookups that answered for any school's id. Each is used only inside other functions of ours
--     (which run with the owner's rights), so the API has no reason to offer them.
revoke execute on function public.check_request_quota(uuid, interval) from public, anon, authenticated;
revoke execute on function public.fn_expense_head_is_leaf(uuid) from public, anon, authenticated;
revoke execute on function public.section_register_submitted(uuid, date) from public, anon, authenticated;
revoke execute on function public.is_guardian_otp_locked(uuid) from public, anon, authenticated;
grant execute on function public.check_request_quota(uuid, interval) to service_role;
grant execute on function public.fn_expense_head_is_leaf(uuid) to service_role;
grant execute on function public.section_register_submitted(uuid, date) to service_role;
grant execute on function public.is_guardian_otp_locked(uuid) to service_role;

--     Four more are used by a view, called by the app, or described as callable by staff, so they
--     stay callable and answer for the caller's own school only (the service key and scheduled jobs,
--     which have no school, as before).
--     can_teach() is left as it is: a yes or no about a teacher and a subject, both named by ids only
--     their own school knows, and the timetable builder calls it thousands of times in one run.
create or replace function app.fn_same_school(p_tenant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.fn_is_backend_session() or p_tenant_id = app.auth_tenant_id();
$$;

revoke execute on function app.fn_same_school(uuid) from public, anon;
grant execute on function app.fn_same_school(uuid) to authenticated, service_role;

create or replace function public.current_consent_text_version(p_tenant_id uuid, p_purpose_code text)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select max(version) from public.consent_text_version
      where tenant_id = p_tenant_id and purpose_code = p_purpose_code and effective_from <= current_date
        and app.fn_same_school(p_tenant_id)),
    1
  );
$$;

alter function public.is_quiet_now(uuid, timestamptz) rename to is_quiet_now_unchecked;
revoke execute on function public.is_quiet_now_unchecked(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.is_quiet_now_unchecked(uuid, timestamptz) to service_role;

create function public.is_quiet_now(p_tenant_id uuid, p_at timestamptz default clock_timestamp())
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.fn_same_school(p_tenant_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return public.is_quiet_now_unchecked(p_tenant_id, p_at);
end;
$$;

revoke execute on function public.is_quiet_now(uuid, timestamptz) from public, anon;
grant execute on function public.is_quiet_now(uuid, timestamptz) to authenticated, service_role;

-- Whether a family has agreed to a purpose for a child: for a child of another school the answer is
-- "no", the same as for a child nobody has asked about.
alter function public.has_consent(uuid, text) rename to has_consent_unchecked;
revoke execute on function public.has_consent_unchecked(uuid, text) from public, anon, authenticated;
grant execute on function public.has_consent_unchecked(uuid, text) to service_role;

create function public.has_consent(p_student_id uuid, p_purpose text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.student s where s.id = p_student_id and app.fn_same_school(s.tenant_id)) then
    return false;
  end if;
  return public.has_consent_unchecked(p_student_id, p_purpose);
end;
$$;

revoke execute on function public.has_consent(uuid, text) from public, anon;
grant execute on function public.has_consent(uuid, text) to authenticated, service_role;

-- Who has to approve a payment of a given size at a campus: that campus's school only.
alter function public.fn_required_approver_role(uuid, bigint, uuid) rename to fn_required_approver_role_unchecked;
revoke execute on function public.fn_required_approver_role_unchecked(uuid, bigint, uuid) from public, anon, authenticated;
grant execute on function public.fn_required_approver_role_unchecked(uuid, bigint, uuid) to service_role;

create function public.fn_required_approver_role(p_campus_id uuid, p_amount_paisa bigint, p_head_id uuid)
returns public.app_role
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.campus c where c.id = p_campus_id and app.fn_same_school(c.tenant_id)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return public.fn_required_approver_role_unchecked(p_campus_id, p_amount_paisa, p_head_id);
end;
$$;

revoke execute on function public.fn_required_approver_role(uuid, bigint, uuid) from public, anon;
grant execute on function public.fn_required_approver_role(uuid, bigint, uuid) to authenticated, service_role;

-- 5e. Six messaging policies were written for "everyone" (the default when a policy names no role).
--     Each is tied to the caller's school, so anon never matched, but a policy says who it is for.
alter policy comm_quiet_hours_override_isolation on public.comm_quiet_hours_override to authenticated;
alter policy comm_trigger_fire_isolation on public.comm_trigger_fire to authenticated;
alter policy comm_trigger_rule_isolation on public.comm_trigger_rule to authenticated;
alter policy message_campaign_isolation on public.message_campaign to authenticated;
alter policy quiet_hours_bypass_log_isolation on public.quiet_hours_bypass_log to authenticated;
alter policy tenant_comm_policy_tenant_isolation on public.tenant_comm_policy to authenticated;
