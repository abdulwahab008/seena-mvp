-- Audit step 3.33b (HR-12): leave balances that follow the leave year.
--
-- What was wrong (ids are from ACADEMY_AUDIT.md):
--  HR-12  (a) Nobody received leave unless someone pressed "set up standard leave" again each
--             year; a person hired afterwards had no leave at all.
--         (b) A balance was the sum of every entry ever written, so unused days rolled into
--             the next year without limit. The carry-over limit on a leave type was stored and
--             never applied.
--         (c) The ledger was described as append-only, but changing a leave type's days
--             rewrote the grant rows already in it.
--
-- The rule now:
--   * The leave year is the calendar year (Pakistan time).
--   * A nightly job gives every working employee the year's days of each yearly leave type
--     they are eligible for, and the month's share of each monthly type. It writes each of
--     these once (leave_ledger.period_key).
--   * When a year ends, what was unused on 31 December lapses, except the days the leave
--     type lets a person carry over (carry_forward_cap_days; empty means none). Leave that
--     was applied for last year but starts this year counts against this year.
--     Leave types with no automatic grant (maternity, Hajj) are given by hand and do not lapse.
--   * Nothing in the ledger is changed or removed. A change to a leave type's days is a new
--     entry for the difference.
set lock_timeout = '5s';

-- ── 1. the ledger is append-only ──────────────────────────────────────────────────────────────
-- A row may still go when the employee or the school it belongs to is deleted (a cascade).
create or replace function app.tg_leave_ledger_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then
    return old;
  end if;
  raise exception 'LEAVE_LEDGER_APPEND_ONLY' using errcode = '42501',
    hint = 'Leave entries are never changed or removed. Correct a balance with a new entry.';
end;
$$;
revoke all on function app.tg_leave_ledger_append_only() from public, anon, authenticated;

drop trigger if exists leave_ledger_append_only on public.leave_ledger;
create trigger leave_ledger_append_only before update or delete on public.leave_ledger
  for each row execute function app.tg_leave_ledger_append_only();

-- ── 2. one school, one day: close last year, give this year's leave ───────────────────────────
-- Safe to run any number of times on the same day or on later days.
create or replace function app.fn_leave_run_tenant(p_tenant uuid, p_today date, p_by uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_year       int := extract(year from p_today)::int;
  v_year_start date := make_date(extract(year from p_today)::int, 1, 1);
  v_boundary   timestamptz := (make_date(extract(year from p_today)::int, 1, 1)::timestamp at time zone 'Asia/Karachi');
  v_lapsed     int := 0;
  v_granted    int := 0;
  v_accrued    int := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended('leave_year:' || p_tenant::text, 0));

  -- Last year's unused days. Only what was in the ledger before the year began is counted, and
  -- entries of an application for leave that starts this year are left out: that leave belongs
  -- to this year. The figure therefore does not move however late the job runs.
  with typ as (
    select lt.id, coalesce(lt.carry_forward_cap_days, 0) as cap
      from public.leave_type lt
     where lt.tenant_id = p_tenant
       and lt.accrual_method in ('annual_grant', 'monthly_accrual')
  ),
  closing as (
    select ll.staff_id, ll.leave_type_id, sum(ll.days) as closing
      from public.leave_ledger ll
      join typ on typ.id = ll.leave_type_id
      join public.staff s on s.id = ll.staff_id and s.employment_status <> 'exited'
     where ll.tenant_id = p_tenant
       and ll.created_at < v_boundary
       and not exists (
         select 1 from public.leave_application la
          where la.id = ll.reference_id and la.from_date >= v_year_start
       )
     group by ll.staff_id, ll.leave_type_id
  )
  insert into public.leave_ledger (tenant_id, staff_id, leave_type_id, entry_type, days, period_key, created_by)
  select p_tenant, c.staff_id, c.leave_type_id, 'lapse', -(c.closing - typ.cap), (v_year - 1)::text, p_by
    from closing c
    join typ on typ.id = c.leave_type_id
   where c.closing > typ.cap
     and not exists (
       select 1 from public.leave_ledger x
        where x.staff_id = c.staff_id and x.leave_type_id = c.leave_type_id
          and x.entry_type = 'lapse' and x.period_key = (v_year - 1)::text
     )
  on conflict do nothing;
  get diagnostics v_lapsed = row_count;

  -- This year's days of each yearly leave type, for everyone working who is eligible for it.
  insert into public.leave_ledger (tenant_id, staff_id, leave_type_id, entry_type, days, period_key, created_by)
  select p_tenant, s.id, lt.id, 'grant', lt.entitlement_days, v_year::text, p_by
    from public.staff s
    join public.leave_type lt on lt.tenant_id = s.tenant_id
   where s.tenant_id = p_tenant
     and s.employment_status in ('active', 'on_leave')
     and lt.is_active
     and lt.accrual_method = 'annual_grant'
     and lt.entitlement_days > 0
     and lt.eligible_genders @> array[s.gender::text]
     and lt.eligible_contract_types @> array[s.contract_type]
     and lt.effective_from = (
       select max(lt2.effective_from) from public.leave_type lt2
        where lt2.tenant_id = lt.tenant_id and lt2.code = lt.code and lt2.effective_from <= p_today
     )
     -- not given yet this year, under this leave type or an earlier version of it (same code)
     and not exists (
       select 1 from public.leave_ledger x
         join public.leave_type xt on xt.id = x.leave_type_id
        where x.staff_id = s.id and xt.tenant_id = lt.tenant_id and xt.code = lt.code
          and x.entry_type = 'grant' and x.period_key = v_year::text
     )
  on conflict do nothing;
  get diagnostics v_granted = row_count;

  -- A twelfth of the year's days for each month so far of each monthly leave type, from the
  -- month the person joined or the leave type began, whichever is later.
  insert into public.leave_ledger (tenant_id, staff_id, leave_type_id, entry_type, days, period_key, created_by)
  select p_tenant, s.id, lt.id, 'accrual', round(lt.entitlement_days / 12, 2), to_char(m.month_start, 'YYYY-MM'), p_by
    from public.staff s
    join public.leave_type lt on lt.tenant_id = s.tenant_id
    cross join lateral generate_series(v_year_start::timestamp, date_trunc('month', p_today::timestamp), interval '1 month') as m(month_start)
   where s.tenant_id = p_tenant
     and s.employment_status in ('active', 'on_leave')
     and lt.is_active
     and lt.accrual_method = 'monthly_accrual'
     and round(lt.entitlement_days / 12, 2) > 0
     and lt.eligible_genders @> array[s.gender::text]
     and lt.eligible_contract_types @> array[s.contract_type]
     and lt.effective_from = (
       select max(lt2.effective_from) from public.leave_type lt2
        where lt2.tenant_id = lt.tenant_id and lt2.code = lt.code and lt2.effective_from <= p_today
     )
     and m.month_start >= date_trunc('month', greatest(s.doj, lt.effective_from)::timestamp)
     and not exists (
       select 1 from public.leave_ledger x
         join public.leave_type xt on xt.id = x.leave_type_id
        where x.staff_id = s.id and xt.tenant_id = lt.tenant_id and xt.code = lt.code
          and x.entry_type = 'accrual' and x.period_key = to_char(m.month_start, 'YYYY-MM')
     )
  on conflict do nothing;
  get diagnostics v_accrued = row_count;

  return jsonb_build_object('lapsed', v_lapsed, 'granted', v_granted, 'accrued', v_accrued);
end;
$$;
revoke all on function app.fn_leave_run_tenant(uuid, date, uuid) from public, anon, authenticated;
grant execute on function app.fn_leave_run_tenant(uuid, date, uuid) to service_role;

-- ── 3. the nightly job: every school that is being served ─────────────────────────────────────
create or replace function public.leave_year_run(p_today date default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today   date := coalesce(p_today, app.fn_karachi_today());
  r         record;
  v_one     jsonb;
  v_schools int := 0;
  v_lapsed  int := 0;
  v_granted int := 0;
  v_accrued int := 0;
begin
  for r in select t.id from public.tenant t where app.fn_tenant_is_served(t.id) order by t.id loop
    v_one := app.fn_leave_run_tenant(r.id, v_today, null);
    v_schools := v_schools + 1;
    v_lapsed  := v_lapsed  + (v_one ->> 'lapsed')::int;
    v_granted := v_granted + (v_one ->> 'granted')::int;
    v_accrued := v_accrued + (v_one ->> 'accrued')::int;
  end loop;
  return jsonb_build_object('run_date', v_today, 'schools', v_schools, 'lapsed', v_lapsed, 'granted', v_granted, 'accrued', v_accrued);
end;
$$;
revoke all on function public.leave_year_run(date) from public, anon, authenticated;
grant execute on function public.leave_year_run(date) to service_role;

-- ── 4. "set up standard leave" gives this year's leave through the same rule ──────────────────
create or replace function public.initialize_school_leave_policies()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id     uuid := app.auth_tenant_id();
  v_today         date := app.fn_karachi_today();
  v_year_start    date := make_date(extract(year from app.fn_karachi_today())::int, 1, 1);
  v_created_types int := 0;
  v_staff_count   int := 0;
  v_run           jsonb;
  t               record;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'hr_manager') or v_tenant_id is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  -- Casual 10 paid, Sick 8 paid (proof after 2 days), Unpaid 30; Maternity 90 and Hajj 30 are
  -- given by hand when they are needed.
  for t in
    select * from (values
      ('CASUAL',    'Casual Leave',                     10::numeric, 'annual_grant'::public.leave_accrual_method, true,  null::smallint, array['male', 'female', 'other']),
      ('SICK',      'Sick / Medical Leave',              8::numeric, 'annual_grant'::public.leave_accrual_method, true,  2::smallint,    array['male', 'female', 'other']),
      ('UNPAID',    'Unpaid Leave (Loss of Pay)',       30::numeric, 'annual_grant'::public.leave_accrual_method, false, null::smallint, array['male', 'female', 'other']),
      ('MATERNITY', 'Maternity Leave (Unpaid)',         90::numeric, 'none'::public.leave_accrual_method,         false, null::smallint, array['female']),
      ('HAJJ',      'Hajj / Pilgrimage Leave (Unpaid)', 30::numeric, 'none'::public.leave_accrual_method,         false, null::smallint, array['male', 'female', 'other'])
    ) as v(code, name_en, days, accrual, is_paid, doc_after, genders)
  loop
    if not exists (select 1 from public.leave_type where tenant_id = v_tenant_id and code = t.code) then
      insert into public.leave_type (
        tenant_id, code, name_en, entitlement_days, accrual_method, is_paid,
        doc_required_after_days, eligible_genders, eligible_contract_types, effective_from
      ) values (
        v_tenant_id, t.code, t.name_en, t.days, t.accrual, t.is_paid,
        t.doc_after, t.genders, array['permanent', 'contract', 'probation'], v_year_start
      );
      v_created_types := v_created_types + 1;
    end if;
  end loop;

  v_run := app.fn_leave_run_tenant(v_tenant_id, v_today, auth.uid());

  select count(*)::int into v_staff_count
    from public.staff where tenant_id = v_tenant_id and employment_status = 'active';

  return jsonb_build_object(
    'leave_types_created', v_created_types,
    'staff_credited', v_staff_count,
    'grants_written', (v_run ->> 'granted')::int
  );
end;
$$;
revoke execute on function public.initialize_school_leave_policies() from public, anon;
grant execute on function public.initialize_school_leave_policies() to authenticated;

-- ── 5. changing a leave type: a new entry for the difference, never a rewritten one ───────────
drop function if exists public.update_school_leave_policy(uuid, text, numeric, boolean, smallint, boolean, boolean);
create function public.update_school_leave_policy(
  p_id                       uuid,
  p_name_en                  text,
  p_entitlement_days         numeric,
  p_is_paid                  boolean,
  p_doc_required_after_days  smallint default null,
  p_is_active                boolean default true,
  p_sync_active_staff        boolean default true,
  p_carry_forward_cap_days   numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id     uuid := app.auth_tenant_id();
  v_today         date := app.fn_karachi_today();
  v_year          text := extract(year from app.fn_karachi_today())::int::text;
  v_boundary      timestamptz := (make_date(extract(year from app.fn_karachi_today())::int, 1, 1)::timestamp at time zone 'Asia/Karachi');
  v_old_days      numeric;
  v_adjusted      int := 0;
  v_run           jsonb;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'hr_manager') or v_tenant_id is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_entitlement_days is null or p_entitlement_days < 0 then
    raise exception 'DAYS_INVALID' using errcode = '22023';
  end if;
  if p_carry_forward_cap_days is not null and p_carry_forward_cap_days < 0 then
    raise exception 'CARRY_INVALID' using errcode = '22023';
  end if;

  select entitlement_days into v_old_days
    from public.leave_type
   where id = p_id and tenant_id = v_tenant_id
     for update;
  if v_old_days is null then
    raise exception 'LEAVE_POLICY_NOT_FOUND' using errcode = 'P0002';
  end if;

  update public.leave_type
     set name_en = trim(p_name_en),
         entitlement_days = p_entitlement_days,
         is_paid = p_is_paid,
         doc_required_after_days = p_doc_required_after_days,
         is_active = p_is_active,
         carry_forward_cap_days = nullif(p_carry_forward_cap_days, 0)
   where id = p_id and tenant_id = v_tenant_id;

  if p_sync_active_staff and p_entitlement_days is distinct from v_old_days then
    -- People who already have this year's grant: one new entry that brings what they were
    -- given this year (the grant and any earlier such entries, which carry the leave type as
    -- their reference) to the new figure.
    insert into public.leave_ledger (tenant_id, staff_id, leave_type_id, entry_type, days, reference_id, created_by)
    select v_tenant_id, g.staff_id, p_id, 'grant', p_entitlement_days - g.given, p_id, auth.uid()
      from (
        select ll.staff_id, sum(ll.days) as given
          from public.leave_ledger ll
          join public.staff s on s.id = ll.staff_id and s.employment_status in ('active', 'on_leave')
         where ll.tenant_id = v_tenant_id
           and ll.leave_type_id = p_id
           and ll.entry_type = 'grant'
           and (ll.period_key = v_year or (ll.period_key is null and ll.reference_id = p_id and ll.created_at >= v_boundary))
         group by ll.staff_id
        having bool_or(ll.period_key = v_year)
      ) g
     where p_entitlement_days - g.given <> 0;
    get diagnostics v_adjusted = row_count;

    -- Everyone else who is eligible receives the year's grant at the new figure.
    v_run := app.fn_leave_run_tenant(v_tenant_id, v_today, auth.uid());
  end if;

  return jsonb_build_object(
    'success', true,
    'id', p_id,
    'staff_updated', v_adjusted + coalesce((v_run ->> 'granted')::int, 0)
  );
end;
$$;
revoke execute on function public.update_school_leave_policy(uuid, text, numeric, boolean, smallint, boolean, boolean, numeric) from public, anon;
grant execute on function public.update_school_leave_policy(uuid, text, numeric, boolean, smallint, boolean, boolean, numeric) to authenticated;

drop function if exists public.create_custom_leave_policy(text, text, numeric, boolean, smallint, boolean);
create function public.create_custom_leave_policy(
  p_code                     text,
  p_name_en                  text,
  p_entitlement_days         numeric,
  p_is_paid                  boolean default false,
  p_doc_required_after_days  smallint default null,
  p_grant_active_staff       boolean default true,
  p_carry_forward_cap_days   numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id  uuid := app.auth_tenant_id();
  v_today      date := app.fn_karachi_today();
  v_id         uuid;
  v_clean_code text := upper(trim(p_code));
  v_run        jsonb;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'hr_manager') or v_tenant_id is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_entitlement_days is null or p_entitlement_days < 0 then
    raise exception 'DAYS_INVALID' using errcode = '22023';
  end if;
  if p_carry_forward_cap_days is not null and p_carry_forward_cap_days < 0 then
    raise exception 'CARRY_INVALID' using errcode = '22023';
  end if;

  if exists (select 1 from public.leave_type where tenant_id = v_tenant_id and code = v_clean_code) then
    raise exception 'LEAVE_CODE_ALREADY_EXISTS' using errcode = '23505';
  end if;

  insert into public.leave_type (
    tenant_id, code, name_en, entitlement_days, accrual_method, is_paid,
    doc_required_after_days, carry_forward_cap_days, eligible_genders, eligible_contract_types, effective_from, is_active
  ) values (
    v_tenant_id, v_clean_code, trim(p_name_en), p_entitlement_days, 'annual_grant', p_is_paid,
    p_doc_required_after_days, nullif(p_carry_forward_cap_days, 0), array['male', 'female', 'other'],
    array['permanent', 'contract', 'probation'], make_date(extract(year from v_today)::int, 1, 1), true
  ) returning id into v_id;

  -- "Now" or "tonight": the nightly job gives the year's days of every yearly leave type, so
  -- leaving the box unticked only waits for it.
  if p_grant_active_staff then
    v_run := app.fn_leave_run_tenant(v_tenant_id, v_today, auth.uid());
  end if;

  return jsonb_build_object(
    'success', true,
    'id', v_id,
    'staff_granted', coalesce((v_run ->> 'granted')::int, 0)
  );
end;
$$;
revoke execute on function public.create_custom_leave_policy(text, text, numeric, boolean, smallint, boolean, numeric) from public, anon;
grant execute on function public.create_custom_leave_policy(text, text, numeric, boolean, smallint, boolean, numeric) to authenticated;

-- ── 6. the job on the list ────────────────────────────────────────────────────────────────────
-- 00:20 in Pakistan, every night. On 1 January it closes the old year and opens the new one;
-- on the first of a month it adds the monthly share; on other nights it gives leave to people
-- who joined or became eligible since the last run.
insert into app.scheduled_job (jobname, schedule, command, purpose, effect) values
  ('leave_year_and_accrual', '20 19 * * *', 'select public.leave_year_run();',
   'Gives each employee the year''s leave and the monthly share, and on 1 January lets last year''s unused days lapse beyond the carry-over limit', 'record')
on conflict (jobname) do update
  set schedule = excluded.schedule,
      command = excluded.command,
      purpose = excluded.purpose,
      effect = excluded.effect,
      updated_at = clock_timestamp();

select * from app.ensure_schedules();
