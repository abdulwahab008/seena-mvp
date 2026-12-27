-- A signed-in session with no school is not "the system" (audit finding SEC-16).
--
-- What was wrong
--   About 45 functions read "no school in the token" as "the database or a scheduled job is calling,
--   so every school is in scope". Five of them sweep every school on their own and are open to any
--   signed-in user:
--     purge_soft_deleted_records   hard-deletes soft-deleted students and enrolments (the caller picks
--                                  the age, so 0 means all of them)
--     purge_import_staging         deletes staged import rows
--     purge_timetable_exports      deletes timetable export files
--     sweep_attendance_locks       locks attendance days
--     fn_relock_expired_unlocks    re-locks marks
--   Others take an id and then skip the school check when there is no school, among them the mark
--   entry, approval and result sheets and app.fn_can_enter_marks.
--
--   Who has a session with no school: a self-registered account (until sign-up is switched off), and
--   since the audit migrations also an account on a temporary password (AUTH-07), a session waiting
--   for its second sign-in step (AUTH-06) and the staff of a suspended or closed school (HR-17). The
--   audit work therefore widened a hole that was already there.
--
-- What this file does
--   app.auth_tenant_id() answers for a signed-in or anonymous session (database role "authenticated"
--   or "anon") that has no usable school with 00000000-0000-0000-0000-000000000000, an id no school
--   has and no school can have (the check added to public.tenant below). Every "no school means all
--   schools" filter then matches nothing, and every "if there is a school, check it" runs its check
--   and refuses. Nothing else changes for anyone:
--     * a member of a school gets their school, as before;
--     * the database itself, pg_cron jobs and the SQL editor (role "postgres") and the app's service
--       key (role "service_role") still get no school, so scheduled jobs still cover every school;
--     * app.auth_role() still answers 'none' for a session with no school.
--
-- Tested by supabase/tests/database/audit_no_school_is_not_the_system.test.sql.

set lock_timeout = '5s';

-- The id that means "signed in, but no school". It is never a school's id.
create or replace function app.no_school_id()
returns uuid
language sql
immutable
set search_path = ''
as $$
  select '00000000-0000-0000-0000-000000000000'::uuid;
$$;

revoke execute on function app.no_school_id() from public, anon;
grant execute on function app.no_school_id() to authenticated, service_role;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'tenant_id_is_not_the_no_school_id' and conrelid = 'public.tenant'::regclass) then
    alter table public.tenant
      add constraint tenant_id_is_not_the_no_school_id check (id <> '00000000-0000-0000-0000-000000000000'::uuid);
  end if;
end;
$$;

-- Same function as in 20270109010000_audit_sign_in_hardening.sql, with the second line of the
-- coalesce added. current_setting('role') is the role the request runs as (PostgREST and Storage set
-- it for every request), and stays so inside security definer functions; it is 'none' for a
-- connection that never changed role.
create or replace function app.auth_tenant_id()
returns uuid
language sql
stable
as $$
  select coalesce(
    (select nullif(app.jwt() ->> 'tenant_id', '')::uuid
      where app.assert_claims_fresh()
        and app.assert_impersonation_live()
        and not app.sign_in_incomplete()),
    case when coalesce(current_setting('role', true), 'none') in ('authenticated', 'anon')
         then app.no_school_id()
    end
  );
$$;

-- Same function as in 20270108010000_audit_security_guard.sql, except that a session with no school
-- still gets no modules (it used to get none because its school was null).
create or replace function public.resolved_features(p_tenant_id uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with target as (
    select case
             when p_tenant_id is null then nullif(app.auth_tenant_id(), app.no_school_id())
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
