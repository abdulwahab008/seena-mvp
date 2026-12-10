-- Audit step 2.26, part 2 (DB-11): who may do what, and how the school is configured, are
-- now in the audit log; identity numbers, bank account numbers and secrets no longer are.
--
-- What was wrong
--   * 274 of 550 tables had no audit trigger. Most of those are logs, counters, queues and
--     computed figures, where an audit row per write would only be noise. But the list also
--     held the tables that decide access (which campuses a user sees, what a custom role may
--     do, which modules are switched on) and the school's rules (fee policy, late-fee rules,
--     retention policy, approval chains, the bank account printed on challans).
--   * Platform-wide tables (who is a platform admin, what each plan includes, what each
--     built-in role may do) belong to no school, so the school audit log cannot hold them, and
--     nothing else recorded a change to them.
--   * The redaction list covered five tables. CNICs, B-Form numbers, passport numbers, bank
--     account numbers and several tokens were copied into the log in full on every change.
--
-- What this does
--   1. Audit triggers on 43 access-control and configuration tables, the leave ledger and
--      contract pay (45 in all). Tables without a tenant_id name their parent (see app.fn_audit_tenant_via).
--   2. A platform audit log for the tables that belong to no school.
--   3. Redaction of identity numbers, bank account numbers and secrets, for rows written from
--      now on. Rows already in the log keep what they were written with: the log is
--      append-only.
--
-- Pay amounts are deliberately NOT redacted. "Who changed whose salary, from what to what" is
-- the reason an owner opens the audit log; those tables are readable by the owner only
-- (audit_owner_only_table, step 1.16), and contract pay joins that list here.

-- ── 1. access control and configuration ────────────────────────────────────────────────────────

do $$
declare
  t record;
begin
  for t in
    select * from (values
      -- who can see and do what
      ('user_campus', null),
      ('role_permission', 'role'),          -- custom roles; built-in roles go to the platform log
      ('staff_campus', 'staff'),
      ('teach_scope_override', null),
      ('student_portal_account', null),
      ('transport_gps_credential', null),
      ('tenant_feature_override', null),
      ('tenant_subscription', null),
      -- school and campus settings
      ('tenant_setting', null),
      ('tenant_theme', null),
      ('tenant_comm_policy', null),
      ('campus_setting', 'campus'),
      ('campus_portal_policy', null),
      ('campus_class_level', null),
      ('campus_bank_account', 'campus'),
      ('holiday_calendar', null),
      ('department', null),
      ('designation', null),
      -- data retention
      ('retention_policy', null),
      ('purge_hold', null),
      -- fee rules
      ('fee_policy', null),
      ('fee_settlement_policy', null),
      ('gateway_settlement_policy', null),
      ('late_fee_rule', null),
      ('fee_reminder_rule', null),
      ('fee_head_priority', null),
      ('fee_structure_line', 'fee_structure'),
      ('no_dues_policy', null),
      ('sibling_discount_scheme_rank', null),
      ('challan_template', null),
      ('payment_gateway_config', null),
      -- accounts, stock, assets, houses
      ('gl_setting', null),
      ('gl_account', null),
      ('inv_setting', null),
      ('asset_setting', null),
      ('house_setting', null),
      -- messaging rules
      ('homework_notification_policy', null),
      ('comm_trigger_rule', null),
      ('comm_quiet_hours_override', null),
      ('message_template', null),
      -- exams and boards
      ('board_profile', null),
      ('board_group_rule', null),
      -- staff: approval chains, leave balance movements, pay on a contract
      ('leave_approval_chain', null),
      ('leave_ledger', null),
      ('staff_contract_pay', 'staff_contract')
    ) v(table_name, via)
  loop
    execute format('drop trigger if exists %I on public.%I', t.table_name || '_audit', t.table_name);
    if t.via is null then
      execute format(
        'create trigger %I after insert or update or delete on public.%I for each row execute function app.tg_audit_row()',
        t.table_name || '_audit', t.table_name);
    else
      execute format(
        'create trigger %I after insert or update or delete on public.%I for each row execute function app.tg_audit_row(%L)',
        t.table_name || '_audit', t.table_name, t.via);
    end if;
  end loop;
end $$;

-- Pay on a contract is pay: the owner reads its audit rows, a principal does not.
insert into public.audit_owner_only_table (table_name, why) values ('staff_contract_pay', 'salary')
on conflict do nothing;

-- ── 2. the platform audit log ──────────────────────────────────────────────────────────────────

create table if not exists public.platform_audit_log (
  id            uuid primary key default gen_random_uuid(),
  occurred_at   timestamptz not null default clock_timestamp(),
  actor_user_id uuid,
  -- The database role the change came in as: a migration or a console session has no signed-in
  -- user, and "postgres" or "service_role" is then all there is to say about who it was.
  db_role       text not null default session_user,
  action        public.audit_action not null,
  table_name    text not null,
  before        jsonb,
  after         jsonb
);
comment on table public.platform_audit_log is
  'Changes to tables that belong to no single school: platform admins, plans, feature flags, permissions and the built-in roles. Append-only.';

create index if not exists platform_audit_log_time_idx on public.platform_audit_log (occurred_at desc);

alter table public.platform_audit_log enable row level security;
revoke all on public.platform_audit_log from public, anon, authenticated;
grant select on public.platform_audit_log to authenticated;
grant select on public.platform_audit_log to service_role;

drop policy if exists platform_audit_log_platform_read on public.platform_audit_log;
create policy platform_audit_log_platform_read on public.platform_audit_log
  for select to authenticated
  using ((select app.is_platform_admin()));

drop policy if exists portal_roles_blocked on public.platform_audit_log;
create policy portal_roles_blocked on public.platform_audit_log as restrictive for all to authenticated
  using ((select app.auth_role()) not in ('parent', 'student'))
  with check ((select app.auth_role()) not in ('parent', 'student'));

create or replace function app.tg_platform_audit_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
begin
  -- role_permission holds both kinds of role. A school's own role is in the school's audit log;
  -- only the built-in roles (no tenant) are platform-wide.
  if tg_table_name = 'role_permission'
     and app.fn_audit_tenant_via('role', coalesce(v_new, v_old)) is not null then
    return coalesce(new, old);
  end if;

  insert into public.platform_audit_log (actor_user_id, action, table_name, before, after)
  values ((select auth.uid()), lower(tg_op)::public.audit_action, tg_table_name, v_old, v_new);
  return coalesce(new, old);
end;
$$;
revoke execute on function app.tg_platform_audit_row() from public, anon, authenticated;

create or replace function app.tg_platform_audit_log_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'PLATFORM_AUDIT_LOG_IS_APPEND_ONLY' using errcode = '42501';
end;
$$;
revoke execute on function app.tg_platform_audit_log_append_only() from public, anon, authenticated;

drop trigger if exists platform_audit_log_append_only on public.platform_audit_log;
create trigger platform_audit_log_append_only before update or delete on public.platform_audit_log
  for each row execute function app.tg_platform_audit_log_append_only();
drop trigger if exists platform_audit_log_no_truncate on public.platform_audit_log;
create trigger platform_audit_log_no_truncate before truncate on public.platform_audit_log
  for each statement execute function app.tg_platform_audit_log_append_only();

do $$
declare
  t text;
begin
  foreach t in array array['platform_admin', 'plan', 'plan_feature', 'feature_flag', 'permission', 'role_permission']
  loop
    execute format('drop trigger if exists %I on public.%I', t || '_platform_audit', t);
    execute format(
      'create trigger %I after insert or update or delete on public.%I for each row execute function app.tg_platform_audit_row()',
      t || '_platform_audit', t);
  end loop;
end $$;

-- ── 3. redaction ───────────────────────────────────────────────────────────────────────────────

insert into public.audit_redacted_column (table_name, column_name) values
  -- identity numbers
  ('student', 'b_form_no'),
  ('student', 'bform_digits'),
  ('admission_document', 'b_form_no'),
  ('admission_enquiry', 'parent_cnic'),
  ('family_group', 'father_cnic'),
  ('guardian', 'cnic'),
  ('guardian', 'cnic_digits'),
  ('hostel_gate_pass', 'collector_cnic'),
  ('staff', 'cnic'),
  ('staff', 'passport_no'),
  ('transport_crew', 'cnic'),
  -- bank account numbers
  ('employee_bank_detail', 'account_number'),
  ('employee_bank_detail', 'iban'),
  ('staff_bank_account', 'account_no'),
  ('campus_bank_account', 'account_no'),
  ('campus_bank_account', 'iban'),
  -- secrets, and hashes that stand in for them
  ('student_portal_account', 'initial_password'),
  ('transport_gps_credential', 'secret_hash'),
  ('biometric_device', 'api_key_hash'),
  ('guardian_invite', 'token_hash'),
  ('certificate_issue', 'verify_token')
on conflict do nothing;
