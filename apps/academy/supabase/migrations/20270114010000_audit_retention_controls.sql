-- Audit step 3.30 (HR-03, DB-12): the retention purge removes nothing a school has not asked
-- for, seen and approved.
--
-- What was wrong
--   * retention_purge_nightly() ran for every school, live on every night but the 1st. No
--     school had asked for it, nobody saw what would go before it went, and there was no way
--     to say "not this student" (a court case, a fee dispute, an inspection).
--   * Fee-ledger rows became candidates by their age alone. A child still at the school lost
--     the early years of their fee history, and anyone's balance could change when a charge
--     was deleted a year before the payment that settled it.
--   * A suspended or closed school was purged like any other.
--   * A super admin could start a live run directly.
--
-- What this does
--   1. Purging is off for every school until an owner turns it on (retention_setting).
--   2. A live run is a list first ("awaiting approval"). Nothing on it is touched until an
--      owner or super admin approves it, and an unapproved list lapses after 21 days. The
--      nightly job prepares a list on the 1st of the month for schools that turned purging
--      on, and carries out approved lists. Runs that were in progress when this shipped were
--      never approved by anyone, so they are cancelled here.
--   3. A legal hold on a student (retention_hold) keeps that student's identifiers, name and
--      fee history, and their guardians' contact details, until someone releases it with a
--      note. Rows flagged in purge_hold are kept too.
--   4. Fee history goes only for a student who has left, and in one piece: when the newest
--      entry of the student's whole ledger is past the period.
--   5. Each item is checked again when it is carried out. A student who came back, or was put
--      on hold after the list was approved, is skipped and the reason is recorded. One row
--      that cannot be removed no longer stops the rest.
--   6. Only active schools are processed.

set lock_timeout = '5s';

-- ── which schools are worked on ───────────────────────────────────────────────────────────
create or replace function app.fn_tenant_is_active(p_tenant uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.tenant t where t.id = p_tenant and t.status = 'active' and t.deleted_at is null);
$$;
revoke execute on function app.fn_tenant_is_active(uuid) from public, anon, authenticated;
grant execute on function app.fn_tenant_is_active(uuid) to service_role;

-- ── 1. the school's choice ────────────────────────────────────────────────────────────────
create table public.retention_setting (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null unique references public.tenant(id) on delete cascade,
  purge_enabled boolean not null default false,
  changed_by    uuid references auth.users(id) on delete set null,
  changed_at    timestamptz not null default now()
);
comment on table public.retention_setting is
  'Whether a school has turned the retention purge on. No row, or purge_enabled = false: nothing of that school is ever purged.';
alter table public.retention_setting enable row level security;
create policy retention_setting_read on public.retention_setting for select to authenticated
  using (tenant_id = (select app.auth_tenant_id()) and (select app.auth_role()) in ('owner', 'super_admin'));
create policy portal_roles_blocked on public.retention_setting as restrictive for all to authenticated
  using ((select app.auth_role()) not in ('parent', 'student'))
  with check ((select app.auth_role()) not in ('parent', 'student'));
create trigger retention_setting_audit after insert or update or delete on public.retention_setting
  for each row execute function app.tg_audit_row();

-- ── 3. legal holds ────────────────────────────────────────────────────────────────────────
create table public.retention_hold (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenant(id) on delete cascade,
  student_id   uuid not null references public.student(id) on delete cascade,
  reason       text not null check (length(btrim(reason)) >= 10),
  placed_by    uuid references auth.users(id) on delete set null,
  placed_at    timestamptz not null default now(),
  released_by  uuid references auth.users(id) on delete set null,
  released_at  timestamptz,
  release_note text,
  constraint ck_retention_hold_release check ((released_at is null) = (release_note is null))
);
comment on table public.retention_hold is
  'A student whose records must be kept whatever the retention periods say (a dispute, a court order, an inspection). In force while released_at is null.';
create unique index uq_retention_hold_open on public.retention_hold (student_id) where released_at is null;
create index idx_retention_hold_tenant on public.retention_hold (tenant_id, placed_at desc);
alter table public.retention_hold enable row level security;
create policy retention_hold_read on public.retention_hold for select to authenticated
  using (tenant_id = (select app.auth_tenant_id()) and (select app.auth_role()) in ('owner', 'super_admin', 'principal'));
create policy portal_roles_blocked on public.retention_hold as restrictive for all to authenticated
  using ((select app.auth_role()) not in ('parent', 'student'))
  with check ((select app.auth_role()) not in ('parent', 'student'));
create trigger retention_hold_audit after insert or update or delete on public.retention_hold
  for each row execute function app.tg_audit_row();

create or replace function public.place_retention_hold(p_student_id uuid, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.auth_tenant_id();
  v_uid    uuid := (select auth.uid());
  v_id     uuid;
begin
  if app.auth_role() not in ('owner', 'super_admin') or v_tenant is null or v_uid is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then
    raise exception 'HOLD_REASON_REQUIRED' using errcode = '22023', hint = 'Say why these records must be kept, in at least 10 characters.';
  end if;
  if not exists (select 1 from public.student s where s.id = p_student_id and s.tenant_id = v_tenant) then
    raise exception 'STUDENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.retention_hold h where h.student_id = p_student_id and h.released_at is null) then
    raise exception 'HOLD_EXISTS' using errcode = '23505';
  end if;
  insert into public.retention_hold (tenant_id, student_id, reason, placed_by)
  values (v_tenant, p_student_id, btrim(p_reason), v_uid)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.place_retention_hold(uuid, text) from public, anon;
grant execute on function public.place_retention_hold(uuid, text) to authenticated, service_role;

create or replace function public.release_retention_hold(p_hold_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.auth_tenant_id();
  v_uid    uuid := (select auth.uid());
begin
  if app.auth_role() not in ('owner', 'super_admin') or v_tenant is null or v_uid is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_note, ''))) < 10 then
    raise exception 'HOLD_NOTE_REQUIRED' using errcode = '22023', hint = 'Say why the hold can end, in at least 10 characters.';
  end if;
  update public.retention_hold
     set released_at = now(), released_by = v_uid, release_note = btrim(p_note)
   where id = p_hold_id and tenant_id = v_tenant and released_at is null;
  if not found then
    raise exception 'HOLD_NOT_FOUND' using errcode = 'P0002';
  end if;
end;
$$;
revoke execute on function public.release_retention_hold(uuid, text) from public, anon;
grant execute on function public.release_retention_hold(uuid, text) to authenticated, service_role;

-- ── 2. a run is a list first ──────────────────────────────────────────────────────────────
alter table public.retention_purge_run
  add column if not exists prepared_by   uuid,
  add column if not exists expires_at    timestamptz,
  add column if not exists approved_by   uuid,
  add column if not exists approved_at   timestamptz,
  add column if not exists cancelled_by  uuid,
  add column if not exists cancelled_at  timestamptz,
  add column if not exists cancel_reason text,
  add column if not exists skipped_count int not null default 0,
  add column if not exists last_error    text;

alter table public.retention_purge_run drop constraint if exists retention_purge_run_status_check;
alter table public.retention_purge_run add constraint retention_purge_run_status_check
  check (status in ('awaiting_approval', 'running', 'done', 'failed', 'expired', 'cancelled')) not valid;

-- Ends a list that will not be carried out (any further): what is still pending is marked
-- skipped with the reason. What was already removed stays removed; that cannot be undone.
create or replace function app.fn_close_retention_run(p_run_id uuid, p_status text, p_by uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n int;
begin
  update public.retention_purge_item
     set action_taken = 'skipped', exemption_reason = case p_status when 'expired' then 'lapsed' else 'cancelled' end, processed_at = clock_timestamp()
   where run_id = p_run_id and action_taken = 'pending';
  get diagnostics v_n = row_count;
  update public.retention_purge_run
     set status = p_status, finished_at = clock_timestamp(), cancelled_by = p_by, cancelled_at = clock_timestamp(),
         cancel_reason = p_reason, skipped_count = skipped_count + v_n
   where id = p_run_id and status in ('awaiting_approval', 'running');
end;
$$;
revoke execute on function app.fn_close_retention_run(uuid, text, uuid, text) from public, anon, authenticated;

create or replace function public.set_retention_purge(p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.auth_tenant_id();
  v_uid    uuid := (select auth.uid());
  x        record;
begin
  if app.auth_role() not in ('owner', 'super_admin') or v_tenant is null or v_uid is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_enabled is null then
    raise exception 'VALUE_REQUIRED' using errcode = '22023';
  end if;
  insert into public.retention_setting as rs (tenant_id, purge_enabled, changed_by, changed_at)
  values (v_tenant, p_enabled, v_uid, now())
  on conflict (tenant_id) do update
    set purge_enabled = excluded.purge_enabled, changed_by = excluded.changed_by, changed_at = excluded.changed_at
  where rs.purge_enabled is distinct from excluded.purge_enabled;
  if not p_enabled then
    -- "off" means off now: a list waiting for approval, or one being carried out, stops here
    for x in select id from public.retention_purge_run where tenant_id = v_tenant and not dry_run and status in ('awaiting_approval', 'running') for update loop
      perform app.fn_close_retention_run(x.id, 'cancelled', v_uid, 'Purging was turned off.');
    end loop;
  end if;
end;
$$;
revoke execute on function public.set_retention_purge(boolean) from public, anon;
grant execute on function public.set_retention_purge(boolean) to authenticated, service_role;

-- ── 3, 4. candidates ──────────────────────────────────────────────────────────────────────
create or replace function public.find_retention_candidates(p_tenant uuid, p_as_of date)
returns table (table_name text, row_pk uuid, data_category text, action text, exemption_reason text, storage_bucket text, storage_path text)
language sql
stable
security definer
set search_path = ''
as $$
  with years as (
    select app.fn_retention_years(p_tenant, 'student_identity') as identity_y,
           app.fn_retention_years(p_tenant, 'student_name_gr')  as name_y,
           app.fn_retention_years(p_tenant, 'guardian_contact') as guardian_y,
           app.fn_retention_years(p_tenant, 'fee_ledger')       as ledger_y
  ),
  left_students as (
    -- students whose every enrolment has ended; anchor = the last end date
    select s.id, s.photo_path, s.b_form_no, s.gr_number, max(e.left_on) as last_left,
           exists (select 1 from public.certificate_issue c where c.student_id = s.id and c.status = 'issued') as has_issued_cert,
           exists (select 1 from public.retention_hold h where h.student_id = s.id and h.released_at is null) as held,
           exists (select 1 from public.purge_hold ph where ph.table_name = 'student' and ph.row_id = s.id) as flagged
      from public.student s
      join public.enrolment e on e.student_id = s.id and e.deleted_at is null
     where s.tenant_id = p_tenant
     group by s.id
    having bool_and(e.left_on is not null and e.left_on <= p_as_of)
  ),
  ledger_due as (
    -- A fee history goes in one piece, and only for a student who has left: every entry of
    -- every enrolment must be past the period. Deleting a 2019 charge a year before the 2020
    -- payment that settled it would leave a balance that was never real.
    select ls.id as student_id, ls.held
      from left_students ls cross join years y
     where exists (
             select 1 from public.enrolment e join public.fee_ledger l on l.enrolment_id = e.id
              where e.student_id = ls.id)
       and not exists (
             select 1 from public.enrolment e join public.fee_ledger l on l.enrolment_id = e.id
              where e.student_id = ls.id
                and (date_trunc('year', l.value_date) + interval '1 year' - interval '1 day')::date + make_interval(years => y.ledger_y) >= p_as_of)
  )
  select 'student'::text, ls.id, 'student_identity'::text, 'null_out'::text,
         case when ls.held then 'legal_hold' when ls.flagged then 'purge_hold' end,
         case when ls.photo_path is not null then 'student-photos' end, ls.photo_path
    from left_students ls cross join years y
   where (ls.b_form_no is not null or ls.photo_path is not null)
     and ls.last_left + make_interval(years => y.identity_y) <= p_as_of
  union all
  select 'student', ls.id, 'student_name_gr', 'pseudonymise',
         case when ls.held then 'legal_hold' when ls.has_issued_cert then 'issued_certificate_register' when ls.flagged then 'purge_hold' end, null, null
    from left_students ls cross join years y
   where ls.gr_number not like 'PSEUDO-%'
     and ls.last_left + make_interval(years => y.name_y) <= p_as_of
  union all
  select 'guardian', g.id, 'guardian_contact', 'null_out',
         case when exists (select 1 from public.student_guardian sg
                             join public.retention_hold h on h.student_id = sg.student_id and h.released_at is null
                            where sg.guardian_id = g.id) then 'legal_hold'
              when exists (select 1 from public.purge_hold ph where ph.table_name = 'guardian' and ph.row_id = g.id) then 'purge_hold' end,
         null, null
    from public.guardian g cross join years y
   where g.tenant_id = p_tenant
     and (g.cnic is not null or g.phone_e164 is not null or g.alt_phone is not null or g.email is not null)
     and exists (select 1 from public.student_guardian sg where sg.guardian_id = g.id)
     and not exists (
       -- a guardian keeps their contact data while ANY linked child is still enrolled or recently left
       select 1 from public.student_guardian sg
        where sg.guardian_id = g.id
          and not exists (
            select 1 from left_students ls
             where ls.id = sg.student_id
               and ls.last_left + make_interval(years => y.guardian_y) <= p_as_of))
  union all
  select 'fee_ledger', l.id, 'fee_ledger', 'delete',
         case when d.held then 'legal_hold'
              when exists (select 1 from public.purge_hold ph where ph.table_name = 'fee_ledger' and ph.row_id = l.id) then 'purge_hold' end,
         null, null
    from ledger_due d
    join public.enrolment e on e.student_id = d.student_id
    join public.fee_ledger l on l.enrolment_id = e.id and l.tenant_id = p_tenant;
$$;
revoke execute on function public.find_retention_candidates(uuid, date) from public, anon, authenticated;
grant execute on function public.find_retention_candidates(uuid, date) to service_role;

-- Writes the list. A dry run ends here. A live run waits for approval, unless there is
-- nothing on it to remove.
create or replace function app.fn_start_retention_run(p_tenant uuid, p_as_of date, p_dry_run boolean)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id      uuid;
  v_pending int;
  v_exempt  int;
  v_all     int;
begin
  if not p_dry_run then
    -- one open list per school
    perform pg_advisory_xact_lock(hashtextextended('retention_run:' || p_tenant::text, 0));
    if exists (select 1 from public.retention_purge_run where tenant_id = p_tenant and not dry_run and status in ('awaiting_approval', 'running')) then
      raise exception 'RETENTION_RUN_OPEN' using errcode = '55000', hint = 'Approve or cancel the list that is already open first.';
    end if;
  end if;
  insert into public.retention_purge_run (tenant_id, as_of, dry_run, status, prepared_by, expires_at)
  values (p_tenant, p_as_of, p_dry_run, case when p_dry_run then 'running' else 'awaiting_approval' end, (select auth.uid()),
          case when not p_dry_run then now() + interval '21 days' end)
  returning id into v_id;
  insert into public.retention_purge_item (run_id, table_name, row_pk, data_category, action_taken, planned_action, exemption_reason, storage_bucket, storage_path)
  select v_id, c.table_name, c.row_pk, c.data_category,
         case when c.exemption_reason is not null then 'exempt' when p_dry_run then 'dry_run' else 'pending' end,
         c.action, c.exemption_reason, c.storage_bucket, c.storage_path
    from public.find_retention_candidates(p_tenant, p_as_of) c
  on conflict do nothing;
  select count(*), count(*) filter (where i.action_taken = 'exempt'), count(*) filter (where i.action_taken = 'pending')
    into v_all, v_exempt, v_pending
    from public.retention_purge_item i where i.run_id = v_id;
  update public.retention_purge_run r
     set candidates_count = v_all,
         exempted_count = v_exempt,
         status = case when p_dry_run or v_pending = 0 then 'done' else 'awaiting_approval' end,
         finished_at = case when p_dry_run or v_pending = 0 then clock_timestamp() end,
         expires_at = case when p_dry_run or v_pending = 0 then null else r.expires_at end
   where r.id = v_id;
  return v_id;
end;
$$;
revoke execute on function app.fn_start_retention_run(uuid, date, boolean) from public, anon, authenticated;

-- A dry run (owner or super admin, any time), or a list for approval (only once the school
-- has turned purging on). Neither removes anything.
create or replace function public.start_retention_run(p_dry_run boolean default true)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.auth_tenant_id();
begin
  if app.auth_role() not in ('owner', 'super_admin') or v_tenant is null or (select auth.uid()) is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not coalesce(p_dry_run, true)
     and not coalesce((select rs.purge_enabled from public.retention_setting rs where rs.tenant_id = v_tenant), false) then
    raise exception 'RETENTION_PURGE_OFF' using errcode = '55000', hint = 'Turn purging on for the school first.';
  end if;
  return app.fn_start_retention_run(v_tenant, app.fn_karachi_today(), coalesce(p_dry_run, true));
end;
$$;
revoke execute on function public.start_retention_run(boolean) from public, anon;
grant execute on function public.start_retention_run(boolean) to authenticated, service_role;

create or replace function public.approve_retention_run(p_run_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r     public.retention_purge_run%rowtype;
  v_uid uuid := (select auth.uid());
begin
  if app.auth_role() not in ('owner', 'super_admin') or v_uid is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into r from public.retention_purge_run where id = p_run_id and tenant_id = app.auth_tenant_id() and not dry_run for update;
  if not found then
    raise exception 'RETENTION_RUN_NOT_FOUND' using errcode = 'P0002';
  end if;
  if r.status <> 'awaiting_approval' then
    raise exception 'RETENTION_RUN_NOT_AWAITING' using errcode = '55000';
  end if;
  if r.expires_at is not null and r.expires_at <= now() then
    raise exception 'RETENTION_RUN_LAPSED' using errcode = '55000', hint = 'This list is more than 21 days old. Prepare a new one.';
  end if;
  if not coalesce((select rs.purge_enabled from public.retention_setting rs where rs.tenant_id = r.tenant_id), false) then
    raise exception 'RETENTION_PURGE_OFF' using errcode = '55000';
  end if;
  if not app.fn_tenant_is_active(r.tenant_id) then
    raise exception 'TENANT_NOT_ACTIVE' using errcode = '55000';
  end if;
  update public.retention_purge_run set status = 'running', approved_by = v_uid, approved_at = now(), finished_at = null where id = p_run_id;
end;
$$;
revoke execute on function public.approve_retention_run(uuid) from public, anon;
grant execute on function public.approve_retention_run(uuid) to authenticated, service_role;

create or replace function public.cancel_retention_run(p_run_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r     public.retention_purge_run%rowtype;
  v_uid uuid := (select auth.uid());
begin
  if app.auth_role() not in ('owner', 'super_admin') or v_uid is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'CANCEL_REASON_REQUIRED' using errcode = '22023';
  end if;
  select * into r from public.retention_purge_run where id = p_run_id and tenant_id = app.auth_tenant_id() and not dry_run for update;
  if not found then
    raise exception 'RETENTION_RUN_NOT_FOUND' using errcode = 'P0002';
  end if;
  if r.status not in ('awaiting_approval', 'running') then
    raise exception 'RETENTION_RUN_CLOSED' using errcode = '55000';
  end if;
  perform app.fn_close_retention_run(p_run_id, 'cancelled', v_uid, btrim(p_reason));
end;
$$;
revoke execute on function public.cancel_retention_run(uuid, text) from public, anon;
grant execute on function public.cancel_retention_run(uuid, text) to authenticated, service_role;

-- ── 5. carrying out an approved list: batched, resumable, each item checked again ─────────
create or replace function public.apply_retention_purge(p_run_id uuid, p_batch_size int default 500)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  r         public.retention_purge_run%rowtype;
  it        record;
  v_done    int := 0;
  v_skipped int := 0;
  v_exempt  int := 0;
  v_extra   int;
  v_state   text;
  v_added   text[];
  v_pending int;
begin
  select * into r from public.retention_purge_run where id = p_run_id and status = 'running' and not dry_run for update;
  if not found then
    return 0;
  end if;
  if r.approved_at is null then
    raise exception 'RETENTION_RUN_NOT_APPROVED' using errcode = '55000';
  end if;
  if not coalesce((select rs.purge_enabled from public.retention_setting rs where rs.tenant_id = r.tenant_id), false) then
    raise exception 'RETENTION_PURGE_OFF' using errcode = '55000';
  end if;
  if not app.fn_tenant_is_active(r.tenant_id) then
    raise exception 'TENANT_NOT_ACTIVE' using errcode = '55000';
  end if;

  insert into public.retention_bypass_tx (txid, run_id) values (txid_current(), p_run_id) on conflict do nothing;
  -- keep the removed values out of the purge's own audit rows
  with ins as (
    insert into public.audit_redacted_column (table_name, column_name)
    select t, c from (values
      ('student','b_form_no'),('student','bform_digits'),('student','photo_path'),('student','name_en'),('student','name_ur'),('student','name_ur_roman'),
      ('student','father_name_en'),('student','father_name_ur'),('student','gr_number'),('student','gr_digits'),
      ('guardian','cnic'),('guardian','cnic_digits'),('guardian','phone_e164'),('guardian','alt_phone'),('guardian','phone_last10'),('guardian','alt_phone_last10'),('guardian','email')
    ) v(t, c)
    on conflict do nothing returning table_name || '.' || column_name)
  select coalesce(array_agg(x), '{}') into v_added from ins x(x);

  -- The batch is locked and compared with today's candidates before anything is changed (the
  -- sort makes the whole query run first). An item that is no longer a candidate is not touched.
  for it in
    with batch as materialized (
      select i.id, i.table_name, i.row_pk, i.data_category
        from public.retention_purge_item i
       where i.run_id = p_run_id and i.action_taken = 'pending'
       order by i.id for update skip locked limit greatest(p_batch_size, 1)
    )
    select b.id, b.table_name, b.row_pk, b.data_category, (c.row_pk is not null) as still_listed, c.exemption_reason as reason_now
      from batch b
      left join public.find_retention_candidates(r.tenant_id, r.as_of) c
        on c.table_name = b.table_name and c.row_pk = b.row_pk and c.data_category = b.data_category
     order by b.id
  loop
    -- already dealt with earlier in this batch (a reversal goes with the entry it reverses)
    if not exists (select 1 from public.retention_purge_item i where i.id = it.id and i.action_taken = 'pending') then
      continue;
    end if;

    if not it.still_listed or it.reason_now is not null then
      update public.retention_purge_item
         set action_taken = case when it.reason_now is not null then 'exempt' else 'skipped' end,
             exemption_reason = coalesce(it.reason_now, 'no_longer_due'), processed_at = clock_timestamp()
       where id = it.id;
      if it.reason_now is not null then v_exempt := v_exempt + 1; else v_skipped := v_skipped + 1; end if;
      continue;
    end if;

    begin
      v_extra := 0;
      if it.data_category = 'student_identity' then
        update public.student set b_form_no = null, photo_path = null where id = it.row_pk and tenant_id = r.tenant_id;
      elsif it.data_category = 'student_name_gr' then
        update public.student set
          name_en = 'PSEUDO-' || substr(encode(extensions.digest(r.tenant_id::text || it.row_pk::text || 'name', 'sha256'), 'hex'), 1, 10),
          name_ur = null, father_name_en = null, father_name_ur = null,
          gr_number = 'PSEUDO-' || substr(encode(extensions.digest(r.tenant_id::text || it.row_pk::text || 'gr', 'sha256'), 'hex'), 1, 10)
         where id = it.row_pk and tenant_id = r.tenant_id;
      elsif it.data_category = 'guardian_contact' then
        update public.guardian set cnic = null, phone_e164 = null, alt_phone = null, email = null where id = it.row_pk and tenant_id = r.tenant_id;
      elsif it.data_category = 'fee_ledger' then
        -- a reversal points at the entry it reverses, so it has to go first; it is on this list too
        with gone as (
          delete from public.fee_ledger l
           where l.reversal_of_id = it.row_pk and l.tenant_id = r.tenant_id
             and exists (select 1 from public.retention_purge_item i2
                          where i2.run_id = p_run_id and i2.table_name = 'fee_ledger' and i2.row_pk = l.id and i2.action_taken = 'pending')
          returning l.id)
        update public.retention_purge_item i2
           set action_taken = 'delete', processed_at = clock_timestamp()
          from gone
         where i2.run_id = p_run_id and i2.table_name = 'fee_ledger' and i2.row_pk = gone.id and i2.action_taken = 'pending';
        get diagnostics v_extra = row_count;
        delete from public.fee_ledger where id = it.row_pk and tenant_id = r.tenant_id;
      end if;
      update public.retention_purge_item set action_taken = planned_action, processed_at = clock_timestamp() where id = it.id;
      v_done := v_done + 1 + v_extra;
    exception when others then
      -- One row that cannot be removed (something still points at it, say) must not stop the
      -- rest of the list, or every other school after this one. The reason is kept on the item.
      get stacked diagnostics v_state = returned_sqlstate;
      update public.retention_purge_item
         set action_taken = 'skipped', exemption_reason = 'error ' || v_state, processed_at = clock_timestamp()
       where id = it.id;
      v_skipped := v_skipped + 1;
    end;
  end loop;

  delete from public.audit_redacted_column where table_name || '.' || column_name = any (v_added);
  delete from public.retention_bypass_tx where txid = txid_current();

  update public.retention_purge_run
     set purged_count = purged_count + v_done, skipped_count = skipped_count + v_skipped, exempted_count = exempted_count + v_exempt
   where id = p_run_id;
  select count(*) into v_pending from public.retention_purge_item where run_id = p_run_id and action_taken = 'pending';
  if v_pending = 0 then
    update public.retention_purge_run set status = 'done', finished_at = clock_timestamp() where id = p_run_id;
  end if;
  return v_pending;
end;
$$;
revoke execute on function public.apply_retention_purge(uuid, int) from public, anon, authenticated;
grant execute on function public.apply_retention_purge(uuid, int) to service_role;

-- Tells the people who can approve that a list is waiting.
create or replace function app.fn_notify_retention_list(p_run_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.user_notification (tenant_id, user_id, kind, title, body, link)
  select r.tenant_id, u.user_id, 'retention_list', 'A purge list is waiting for your approval',
         format('%s records of former students are due to be removed. Nothing is removed unless you approve the list. It lapses on %s.',
                (select count(*) from public.retention_purge_item i where i.run_id = r.id and i.action_taken = 'pending'),
                to_char(r.expires_at at time zone 'Asia/Karachi', 'FMDD Mon YYYY')),
         '/settings/retention/' || r.id
    from public.retention_purge_run r
    join public.app_user u on u.tenant_id = r.tenant_id and u.app_role in ('owner', 'super_admin') and u.status = 'active'
   where r.id = p_run_id and r.status = 'awaiting_approval';
$$;
revoke execute on function app.fn_notify_retention_list(uuid) from public, anon, authenticated;

-- 03:30 Asia/Karachi. Only schools that turned purging on, and only while they are active.
-- Carries out approved lists; on the 1st of the month prepares a new list for approval.
-- (The date is an argument so that the tests can say "it is the 1st".)
create or replace function app.fn_retention_nightly(p_today date, p_time_budget interval)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  t       record;
  x       record;
  v_run   uuid;
  v_left  int;
  v_start timestamptz := clock_timestamp();
  v_today date := p_today;
  v_n     int := 0;
begin
  -- a list nobody approved in time lapses, whatever state its school is in
  for x in select id from public.retention_purge_run where status = 'awaiting_approval' and not dry_run and expires_at <= now() for update skip locked loop
    perform app.fn_close_retention_run(x.id, 'expired', null, 'Nobody approved it within 21 days.');
  end loop;

  for t in
    select tn.id
      from public.tenant tn
      join public.retention_setting rs on rs.tenant_id = tn.id and rs.purge_enabled
     where tn.status = 'active' and tn.deleted_at is null
     order by tn.id
  loop
    v_run := null;
    begin
      select id into v_run from public.retention_purge_run where tenant_id = t.id and status = 'running' and not dry_run order by started_at limit 1;
      if v_run is not null then
        loop
          v_left := public.apply_retention_purge(v_run, 500);
          exit when v_left = 0 or clock_timestamp() - v_start > p_time_budget;
        end loop;
      elsif extract(day from v_today) = 1
            and not exists (select 1 from public.retention_purge_run where tenant_id = t.id and not dry_run and status = 'awaiting_approval')
            and exists (select 1 from public.find_retention_candidates(t.id, v_today) c where c.exemption_reason is null) then
        v_run := app.fn_start_retention_run(t.id, v_today, false);
        perform app.fn_notify_retention_list(v_run);
      end if;
      v_n := v_n + 1;
    exception when others then
      -- one school's failure must not stop the others; the run keeps the message and is tried again tomorrow
      raise warning 'retention purge failed for school %: % (%)', t.id, sqlerrm, sqlstate;
      if v_run is not null then
        update public.retention_purge_run set last_error = left(sqlerrm, 500) where id = v_run;
      end if;
    end;
    exit when clock_timestamp() - v_start > p_time_budget;
  end loop;
  return v_n;
end;
$$;
revoke execute on function app.fn_retention_nightly(date, interval) from public, anon, authenticated;

create or replace function public.retention_purge_nightly(p_time_budget interval default interval '20 minutes')
returns int
language sql
security definer
set search_path = ''
as $$
  select app.fn_retention_nightly(app.fn_karachi_today(), p_time_budget);
$$;
revoke execute on function public.retention_purge_nightly(interval) from public, anon, authenticated;
grant execute on function public.retention_purge_nightly(interval) to service_role;

-- ── what the approval screen shows ────────────────────────────────────────────────────────
-- Runs with the caller's own rights: row security on the run decides who gets an answer.
create or replace function public.retention_run_summary(p_run_id uuid)
returns table (data_category text, action_taken text, exemption_reason text, items int)
language sql
stable
set search_path = ''
as $$
  select i.data_category, i.action_taken, i.exemption_reason, count(*)::int
    from public.retention_purge_item i
   where i.run_id = p_run_id
   group by 1, 2, 3
   order by 1, 2, 3;
$$;
revoke execute on function public.retention_run_summary(uuid) from public, anon;
grant execute on function public.retention_run_summary(uuid) to authenticated, service_role;

-- The students on a list, by name, with what would happen to each. Fee entries are counted
-- per student. (Once a list has been carried out the names shown are the pseudonyms.)
create or replace function public.retention_run_students(p_run_id uuid, p_limit int default 500)
returns table (student_id uuid, name_en text, gr_number text, identifiers text, name_and_gr text, fee_entries int, fee_state text, kept_because text)
language sql
stable
set search_path = ''
as $$
  with per_student as (
    select i.row_pk as student_id,
           max(i.action_taken) filter (where i.data_category = 'student_identity') as identifiers,
           max(i.action_taken) filter (where i.data_category = 'student_name_gr') as name_and_gr,
           0 as fee_entries, null::text as fee_state,
           max(i.exemption_reason) as kept_because
      from public.retention_purge_item i
     where i.run_id = p_run_id and i.table_name = 'student'
     group by i.row_pk
    union all
    select e.student_id, null, null, count(*)::int, max(i.action_taken), max(i.exemption_reason)
      from public.retention_purge_item i
      join public.fee_ledger l on l.id = i.row_pk
      join public.enrolment e on e.id = l.enrolment_id
     where i.run_id = p_run_id and i.table_name = 'fee_ledger'
     group by e.student_id
  )
  select s.id, s.name_en, s.gr_number, max(p.identifiers), max(p.name_and_gr), sum(p.fee_entries)::int, max(p.fee_state), max(p.kept_because)
    from per_student p
    join public.student s on s.id = p.student_id
   group by s.id, s.name_en, s.gr_number
   order by s.name_en
   limit least(greatest(coalesce(p_limit, 500), 1), 2000);
$$;
revoke execute on function public.retention_run_students(uuid, int) from public, anon;
grant execute on function public.retention_run_students(uuid, int) to authenticated, service_role;

-- the job list says what the job does now
update app.scheduled_job
   set purpose = 'Carries out the purge lists an owner approved, for schools that turned purging on; on the 1st prepares the next list for approval'
 where jobname = 'retention-purge';

-- ── runs that nobody approved ─────────────────────────────────────────────────────────────
do $$
declare
  x record;
begin
  for x in select id from public.retention_purge_run where status = 'running' and not dry_run loop
    perform app.fn_close_retention_run(x.id, 'cancelled', null, 'Started before purge lists needed approval. Nobody had approved it.');
  end loop;
end;
$$;
