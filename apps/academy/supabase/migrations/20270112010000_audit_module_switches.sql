-- Audit step 2.27, part 1 (HR-06 / ARCH-05): a module that is switched off is off.
--
-- What was wrong
--   A school's plan switches three modules on or off: Homework, Expenses and Transport
--   (feature_flag, plan_feature, tenant_feature_override; resolved by app.feature_enabled_for).
--   The switch hid the menu entries, and four tables refused writes (homework, expense_head,
--   expense_voucher, student_transport). The other 34 tables of the three modules took no notice:
--   with Transport switched off, every transport screen still opened by its address, routes,
--   vehicles, allocations and boarding could still be written, parents could still file
--   transport requests, and the nightly jobs still sent transport reminders and posted the
--   monthly transport fee.
--
-- What this does
--   1. Every table of the three modules gets the same two rules the four had:
--      * a restrictive row-level rule: with the module off, signed-in users (staff, parents and
--        students) read no rows and cannot write through the API. The rows stay where they are
--        and are visible again when the module is switched back on.
--      * a trigger that refuses a signed-in user's insert or update with FEATURE_DISABLED,
--        which also covers the SECURITY DEFINER functions the screens call.
--   2. The jobs that act for a school (transport document reminders, the "not dropped" check,
--      the monthly transport fee) skip a school whose Transport module is off.
--   3. app.gate_module_tables() does (1) for a list of tables, so putting another module behind
--      a switch is one call. See docs/modules.md.
--
-- Jobs and the server itself (no signed-in user) are not stopped by the trigger: housekeeping
-- that serves every school (clearing old drafts, rolling up GPS distance, purging) must not fail
-- because one school's module is off.
--
--   4. Three pieces of work outside the modules keep a module's rows right as a side effect, and
--      must not be refused because that module is off: the year rollover moves bus allocations
--      to the new year's enrolment, merging two duplicate students moves every record of the one
--      to the other, and setting up the chart of accounts links the default expense heads to it.
--      The last two already failed before this change for a school without Expenses or with a
--      transport opt-in row, through the four first rules. They now mark their own statements
--      with app.fn_module_gate_pass(), which both the new and the first trigger let through.
--
-- Not changed: which modules a plan includes, and the default for a school with no plan (on).
-- Those are commercial settings, changed on the platform's Plan and modules screen.

-- ── 1. the write rule ──────────────────────────────────────────────────────────────────────────

-- A database function outside a module that has to keep that module's rows right as part of its
-- own work (see 4 below) calls this with true before the statement and false after it. The mark
-- lasts for the current transaction at most. It cannot be set through the API: no API role may
-- run this function, and the API offers no way to run set_config.
create or replace function app.fn_module_gate_pass(p_open boolean)
returns void
language sql
set search_path = ''
as $$
  select set_config('app.module_gate_pass', case when p_open then 'on' else 'off' end, true);
$$;
revoke execute on function app.fn_module_gate_pass(boolean) from public, anon, authenticated;

create or replace function app.tg_module_gate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code   text := tg_argv[0];
  v_tenant uuid;
begin
  -- Not a person's own write to this module: a job or the server (no signed-in user), a change
  -- that follows from another one (a row of another module removed, which clears its references
  -- here), or work that has marked itself with app.fn_module_gate_pass(). Stopping those would
  -- make an unrelated screen fail because this module is off.
  if (select auth.uid()) is null or pg_trigger_depth() > 1
     or coalesce(current_setting('app.module_gate_pass', true), '') = 'on' then
    return new;
  end if;
  v_tenant := coalesce(nullif(to_jsonb(new) ->> 'tenant_id', '')::uuid, app.auth_tenant_id());
  if not app.feature_enabled_for(v_tenant, v_code) then
    raise exception 'FEATURE_DISABLED' using errcode = '42501', detail = v_code,
      hint = 'This module is switched off for the school.';
  end if;
  return new;
end;
$$;
revoke execute on function app.tg_module_gate() from public, anon, authenticated;

-- The trigger behind the four first rules, unchanged except that it honours the same mark.
create or replace function app.tg_require_feature()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code      text := tg_argv[0];
  v_tenant_id uuid := coalesce((to_jsonb(new) ->> 'tenant_id')::uuid, app.auth_tenant_id());
begin
  if coalesce(current_setting('app.module_gate_pass', true), '') = 'on' then
    return new;
  end if;
  if not app.feature_enabled_for(v_tenant_id, v_code) then
    raise exception 'FEATURE_DISABLED' using errcode = '42501', detail = v_code;
  end if;
  return new;
end;
$$;

-- Puts tables behind a module switch. Safe to run again: existing rules are replaced.
create or replace function app.gate_module_tables(p_feature_code text, p_tables text[])
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_table text;
begin
  if not exists (select 1 from public.feature_flag f where f.code = p_feature_code) then
    raise exception 'FEATURE_UNKNOWN: %', p_feature_code using errcode = '22023';
  end if;
  foreach v_table in array p_tables loop
    execute format('alter table public.%I enable row level security', v_table);
    execute format('drop policy if exists %I on public.%I', v_table || '_module_switch', v_table);
    -- (select ...) so the switch is looked up once per statement, not once per row.
    execute format(
      'create policy %I on public.%I as restrictive for all to authenticated
         using ((select app.feature_enabled(%L))) with check ((select app.feature_enabled(%L)))',
      v_table || '_module_switch', v_table, p_feature_code, p_feature_code);
    execute format('drop trigger if exists %I on public.%I', v_table || '_module_switch', v_table);
    execute format(
      'create trigger %I before insert or update on public.%I
         for each row execute function app.tg_module_gate(%L)',
      v_table || '_module_switch', v_table, p_feature_code);
  end loop;
end;
$$;
revoke execute on function app.gate_module_tables(text, text[]) from public, anon, authenticated;

-- ── 2. the three modules ───────────────────────────────────────────────────────────────────────

-- transport_vehicle_ping (and its daily partitions) is left out on purpose: no user can read or
-- write it at all, and it is the one table written many times a second (GPS). Its only writer,
-- ingest_vehicle_pings(), has its own switch (transport_gps).
select app.gate_module_tables('module.transport', array[
  'transport_route', 'transport_stop', 'transport_fare_slab',
  'transport_vehicle', 'transport_vehicle_document', 'transport_vehicle_override', 'transport_document_alert',
  'transport_crew', 'transport_trip_assignment', 'transport_trip_leg', 'transport_boarding_event', 'transport_exception_alert',
  'transport_allocation', 'transport_waitlist', 'transport_request',
  'transport_gps_credential', 'transport_vehicle_position_latest', 'transport_trip_distance_daily',
  'student_transport'
]);

select app.gate_module_tables('module.expenses', array[
  'expense_head', 'expense_head_campus', 'expense_budget',
  'expense_voucher', 'expense_voucher_approval',
  'petty_cash_account', 'petty_cash_txn', 'petty_cash_reconciliation'
]);

select app.gate_module_tables('module.homework', array[
  'homework', 'homework_attachment',
  'homework_submission', 'homework_submission_file', 'homework_submission_version', 'homework_feedback_history',
  'homework_notification', 'homework_notification_policy', 'homework_load_policy'
]);

-- The four tables that were gated already keep their first rules too
-- (<table>_feature_gate and <table>_require_feature): those refuse a write to a switched-off
-- school from anyone, and their tests rely on it.

-- ── 3. jobs skip a school whose module is off ──────────────────────────────────────────────────

create or replace function public.transport_document_expiry_digest(p_today date default null)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today  date := coalesce(p_today, app.fn_karachi_today());
  c        record;
  v_docs   record;
  v_lines  text;
  v_n      int;
  v_total  int := 0;
  v_ids    uuid[];
begin
  for c in
    select distinct d.tenant_id, d.campus_id
      from public.transport_vehicle_document d
      join public.transport_vehicle v on v.id = d.vehicle_id and v.active
     where d.mandatory and d.expires_on <= v_today + 30
       -- A school whose Transport module is switched off gets no transport reminders.
       and app.feature_enabled_for(d.tenant_id, 'module.transport')
  loop
    select string_agg(format('%s %s: %s (%s)', x.reg_no, x.doc_type, x.expires_on,
                             case when x.expires_on < v_today then 'expired ' || (v_today - x.expires_on) || ' days ago' else 'in ' || (x.expires_on - v_today) || ' days' end),
                      E'\n' order by x.expires_on, x.reg_no),
           count(*), array_agg(x.id)
      into v_lines, v_n, v_ids
      from (
        select distinct on (d.vehicle_id, d.doc_type) d.id, d.expires_on, d.doc_type, v.reg_no
          from public.transport_vehicle_document d
          join public.transport_vehicle v on v.id = d.vehicle_id and v.active
         where d.tenant_id = c.tenant_id and d.campus_id = c.campus_id and d.mandatory
         order by d.vehicle_id, d.doc_type, d.expires_on desc
      ) x
     where x.expires_on <= v_today + 30
       and not exists (select 1 from public.transport_document_alert a where a.document_id = x.id and a.last_sent_on > v_today - 7);
    continue when coalesce(v_n, 0) = 0;

    insert into public.user_notification (tenant_id, user_id, kind, title, body, link)
    select c.tenant_id, au.user_id, 'transport_document_expiry',
           v_n || ' vehicle document' || case when v_n = 1 then '' else 's' end || ' expiring or expired',
           v_lines, '/transport/fleet'
      from public.app_user au
      join public.user_campus uc on uc.user_id = au.user_id and uc.campus_id = c.campus_id
     where au.tenant_id = c.tenant_id and au.app_role in ('transport_manager', 'principal') and au.status = 'active';

    insert into public.transport_document_alert (document_id, tenant_id, last_sent_on)
    select unnest(v_ids), c.tenant_id, v_today
    on conflict (document_id) do update set last_sent_on = excluded.last_sent_on;
    v_total := v_total + v_n;
  end loop;
  return v_total;
end;
$$;

create or replace function public.transport_drop_exception_check(p_date date default null)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_date date := coalesce(p_date, app.fn_karachi_today());
  r      record;
  v_n    int := 0;
begin
  for r in
    select e.id as event_id, e.tenant_id, e.campus_id, st.name_en, st.gr_number, l.route_id, veh.reg_no,
           coalesce((select sp.name from public.transport_allocation a join public.transport_stop sp on sp.id = a.pickup_stop_id
                      where a.student_id = e.student_id and a.route_id = l.route_id and a.starts_on <= l.leg_date and (a.ends_on is null or a.ends_on >= l.leg_date) limit 1), 'unknown stop') as stop_name
      from public.transport_boarding_event e
      join public.transport_trip_leg l on l.id = e.trip_leg_id and l.leg_type = 'pickup' and l.leg_date = v_date
      join public.student st on st.id = e.student_id
      join public.transport_vehicle veh on veh.id = l.vehicle_id
     where e.state = 'boarded'
       and app.feature_enabled_for(e.tenant_id, 'module.transport')
       and not exists (select 1 from public.transport_boarding_event d join public.transport_trip_leg dl on dl.id = d.trip_leg_id
                        where d.student_id = e.student_id and dl.leg_date = v_date and dl.leg_type = 'drop' and d.state = 'dropped')
       and not exists (select 1 from public.transport_exception_alert x where x.boarding_event_id = e.id)
  loop
    insert into public.transport_exception_alert (boarding_event_id, tenant_id) values (r.event_id, r.tenant_id);
    insert into public.user_notification (tenant_id, user_id, kind, title, body, link)
    select r.tenant_id, au.user_id, 'transport_drop_exception', 'Not dropped: ' || r.name_en,
           r.name_en || ' (GR ' || r.gr_number || ') boarded at ' || r.stop_name || ' on vehicle ' || r.reg_no || ' but has not been marked dropped.', '/transport/boarding'
      from public.app_user au
      join public.user_campus uc on uc.user_id = au.user_id and uc.campus_id = r.campus_id
     where au.tenant_id = r.tenant_id and au.app_role = 'transport_manager' and au.status = 'active';
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- The monthly transport fee. While a school's Transport module is off, nothing is posted for it;
-- a month missed that way is posted by running "Post month" for it after switching back on.
create or replace function app.fn_post_transport_month(p_tenant uuid, p_month date)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ms date := date_trunc('month', p_month)::date;
  v_me date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  r    record;
  v_n  int := 0;
begin
  for r in
    select a.id from public.transport_allocation a
     where (p_tenant is null or a.tenant_id = p_tenant) and a.starts_on <= v_me and coalesce(a.ends_on, v_me) >= v_ms
       and a.tenant_id in (select t.id from public.tenant t where app.feature_enabled_for(t.id, 'module.transport'))
     order by a.starts_on, a.created_at
  loop
    v_n := v_n + app.fn_transport_post_allocation(r.id, v_ms);
  end loop;
  return v_n;
end;
$$;
revoke execute on function app.fn_post_transport_month(uuid, date) from public, anon, authenticated;

-- ── 4. work outside the modules that keeps their rows right ────────────────────────────────────

-- Year rollover and "make this the current session": move running bus and hostel allocations to
-- the student's enrolment in the new year. Same as 20270105050000, with the mark around the bus
-- half, so a school that has switched Transport off can still roll its year over and finds its
-- allocations in the right year when it switches Transport back on.
create or replace function app.fn_carry_allocations_forward(p_tenant_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_moved integer := 0;
  v_n     integer;
  v_today date := app.fn_karachi_today();
begin
  perform app.fn_module_gate_pass(true);
  update public.transport_allocation a
     set enrolment_id = n.id
    from public.enrolment n
    join public.academic_session s on s.id = n.session_id and s.is_current
   where a.tenant_id = p_tenant_id
     and (a.ends_on is null or a.ends_on >= v_today)
     and n.id = app.fn_current_enrolment_id(a.student_id)
     and n.id <> a.enrolment_id
     and n.tenant_id = a.tenant_id
     and n.campus_id = a.campus_id;
  get diagnostics v_n = row_count;
  perform app.fn_module_gate_pass(false);
  v_moved := v_moved + v_n;

  update public.hostel_allocation a
     set enrolment_id = n.id
    from public.enrolment n
    join public.academic_session s on s.id = n.session_id and s.is_current
   where a.tenant_id = p_tenant_id
     and (a.ends_on is null or a.ends_on >= v_today)
     and n.id = app.fn_current_enrolment_id(a.student_id)
     and n.id <> a.enrolment_id
     and n.tenant_id = a.tenant_id
     and n.campus_id = a.campus_id;
  get diagnostics v_n = row_count;
  v_moved := v_moved + v_n;

  return v_moved;
end;
$$;
revoke all on function app.fn_carry_allocations_forward(uuid) from public, anon, authenticated;

-- Setting up the chart of accounts (and seeding the default fee heads) links the default expense
-- and fee heads to their accounts. Same as 20261130000700, with the mark around the expense half.
create or replace function app.fn_link_default_head_accounts(p_tenant_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.fn_module_gate_pass(true);
  update public.expense_head h
     set gl_code = m.gl_code
    from (values ('UTILITIES', '5100'), ('REPAIRS', '5400'), ('STATIONERY', '5300'), ('TRANSPORT', '5500'), ('CASH_ADVANCE', '1300')) as m(code, gl_code)
   where h.tenant_id = p_tenant_id and h.code = m.code and nullif(btrim(h.gl_code), '') is null
     and exists (select 1 from public.gl_account a where a.tenant_id = p_tenant_id and a.code = m.gl_code and a.is_active);
  perform app.fn_module_gate_pass(false);
  update public.fee_head h
     set gl_code = m.gl_code
    from (values ('ADMISSION', '4100'), ('TRANSPORT', '4200')) as m(code, gl_code)
   where h.tenant_id = p_tenant_id and h.code = m.code and nullif(btrim(h.gl_code), '') is null
     and exists (select 1 from public.gl_account a where a.tenant_id = p_tenant_id and a.code = m.gl_code and a.is_active);
end;
$$;
revoke execute on function app.fn_link_default_head_accounts(uuid) from public, anon, authenticated;

-- Merging a duplicate student into the record that is kept moves every row that points at the
-- duplicate, in whatever table it is. Same as before, with the mark around the moves: a bus
-- request or a homework submission of the duplicate must not block the merge because the
-- school has since switched that module off.
create or replace function public.merge_students(p_keep_id uuid, p_remove_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  n int;
  v_moved int := 0;
begin
  perform app.fn_assert_merge(p_keep_id, p_remove_id);
  perform app.fn_module_gate_pass(true);
  for r in select * from app.fn_student_references() loop
    begin
      execute format('update %s set %I = $1 where %I = $2', r.table_name, r.column_name, r.column_name) using p_keep_id, p_remove_id;
    exception
      when unique_violation then
        raise exception 'MERGE_CONFLICT' using errcode = '23505', detail = replace(r.table_name::text, 'public.', ''),
          hint = 'Both records have an entry that can exist only once (for example, an enrolment in the same session). Remove one first.';
      when others then
        raise exception 'MERGE_BLOCKED' using errcode = '55000', detail = replace(r.table_name::text, 'public.', '') || ': ' || sqlerrm;
    end;
    get diagnostics n = row_count;
    v_moved := v_moved + n;
  end loop;
  perform app.fn_module_gate_pass(false);
  update public.student set deleted_at = now(), deleted_by = auth.uid(), status = 'inactive' where id = p_remove_id;
  return v_moved;
end;
$$;
revoke execute on function public.merge_students(uuid, uuid) from public, anon;
grant execute on function public.merge_students(uuid, uuid) to authenticated;
