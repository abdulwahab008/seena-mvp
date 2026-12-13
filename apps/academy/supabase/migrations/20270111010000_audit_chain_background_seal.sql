-- Audit step 2.26, part 1 (DB-01 / PERF-01): the audit log no longer makes every write in a
-- school wait in one queue.
--
-- What was wrong
--   app.tg_audit_row() is attached to 276 tables. For every changed row it took a per-school
--   lock (pg_advisory_xact_lock, held until the transaction commits), read the school's last
--   audit row to get its hash, and wrote the new row linked to it. A long transaction (a month's
--   challans, an import, a promotion run) therefore held the lock from its first write to its
--   commit, and the attendance register and the cash counter waited behind it.
--
--   Three more defects came with the same design and are fixed by the same change:
--   * Eleven functions write audit rows directly, without a hash. The chain check treats a row
--     without a hash as a break, so a school's chain read "broken" as soon as one of them ran
--     (changing a user's role, requiring two-step sign-in, a refused write-off).
--   * The hash includes the row's time as text, and the text depends on the session's time
--     zone. Rows written before the database was moved to Pakistan time (20260806001300) no
--     longer matched when checked afterwards.
--   * Nothing ran the chain check on a schedule and nothing told anyone about a break.
--
-- What it is now
--   * Writing: the trigger writes the audit row and nothing else. No lock, no read of the
--     previous row, no hash. The row is "waiting to be linked" (chain_seq is null).
--   * Linking: app.seal_audit_chain() runs every minute. Per school it takes the waiting rows in
--     time order, gives each the next position in the chain (chain_seq) and a hash over its
--     content and the previous row's hash. Only the linker takes a lock, and only against
--     another linker.
--   * Checking: the chain is walked by position. The walk reports a changed row, a row removed
--     from the middle (a gap in positions), a forged row at a position that is taken, and rows
--     removed from the end (the chain is shorter than app.audit_chain_state says).
--     app.check_audit_chain() does this every night in slices of a fixed size, so no run grows
--     with the log; /api/internal/health/watch raises an alert on a break, and
--     public.acknowledge_audit_chain_break() records that a break was looked into so that the
--     check carries on past it. run_audit_chain_verification() remains as "check this school
--     now, all of it".
--   * Neither the linker nor the nightly check does more than a fixed amount of work per run
--     (50,000 and 500,000 rows), whatever the size of the log.
--   * The audit log is append-only for everyone: a row can be linked once and can never be
--     changed afterwards, whoever asks (trigger audit_log_seal_only), and never deleted
--     (trigger audit_log_no_delete; until now the app's server key could delete audit rows).
--   * The hash text is always written in UTC, whatever the session's time zone.
--
-- Rows written before this change keep their content. Their old links are checked once, as far
-- as the old design allows, while they are given a position in the new chain; anything that does
-- not add up is recorded in audit_chain_verification instead of being silently re-linked.
--
-- Between being written and being linked (about a minute) a row is not yet protected by the
-- chain. That is the price of not queueing every write; the append-only trigger covers it against
-- everyone except a database superuser.

-- ── 1. position in the chain, and what the linker remembers per school ─────────────────────────

alter table public.audit_log add column if not exists chain_seq bigint;
comment on column public.audit_log.chain_seq is
  'Position of this row in its school''s chain, set once by app.seal_audit_chain(). Null: written, not linked yet.';

-- The linker reads "what is waiting, oldest first"; the check reads "the chain in order".
create index if not exists audit_log_unsealed_idx on public.audit_log (tenant_id, occurred_at, id) where chain_seq is null;
create index if not exists audit_log_chain_idx on public.audit_log (tenant_id, chain_seq) where chain_seq is not null;

create table if not exists app.audit_chain_state (
  tenant_id        uuid primary key,
  last_seq         bigint not null default 0,
  last_hash        text,
  -- While rows written before this change are being given a position, the old chain's most
  -- recent hash is carried here so the old links can be checked across batches.
  old_chain_hash   text,
  old_rows_checked bigint not null default 0,
  old_rows_flagged bigint not null default 0,
  updated_at       timestamptz not null default clock_timestamp(),
  -- The nightly check walks the chain in slices. While a walk is under way: the position it
  -- has reached, that row's hash, and the rows walked so far.
  check_seq        bigint not null default 0,
  check_hash       text,
  check_rows       bigint not null default 0,
  check_started_at timestamptz,
  checked_at       timestamptz
);
comment on table app.audit_chain_state is
  'One row per school: where its audit chain ends (written by app.seal_audit_chain()) and how far the current check has walked.';

revoke all on app.audit_chain_state from public, anon, authenticated;
grant select on app.audit_chain_state to service_role;

alter table public.audit_chain_verification
  add column if not exists rows_waiting bigint not null default 0,
  add column if not exists broken_chain_seq bigint,
  add column if not exists broken_signature text;
comment on column public.audit_chain_verification.rows_waiting is
  'Audit rows that were written but not yet linked into the chain when this check ran. Normally 0.';
comment on column public.audit_chain_verification.broken_chain_seq is
  'Where in the chain the check stopped: the position of the row that does not fit, or of the last row found when rows are missing from the end.';
comment on column public.audit_chain_verification.broken_signature is
  'Identifies exactly this break (the chain before it, the row, its content). public.acknowledge_audit_chain_break() records it so later checks carry on past this break and no other.';

-- A break that someone has looked into. The check carries on past a row whose signature is here;
-- the same row changed again, or a different break, has a different signature and is reported.
create table if not exists app.audit_chain_known_break (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenant(id) on delete cascade,
  verification_id uuid not null unique,
  signature       text,
  note            text not null,
  acknowledged_by text not null default session_user,
  acknowledged_at timestamptz not null default clock_timestamp()
);
create index if not exists audit_chain_known_break_idx on app.audit_chain_known_break (tenant_id, signature);
comment on table app.audit_chain_known_break is
  'Audit chain breaks that were investigated and acknowledged, with the note that says what was found. Written only by public.acknowledge_audit_chain_break().';
revoke all on app.audit_chain_known_break from public, anon, authenticated;
grant select on app.audit_chain_known_break to service_role;

-- ── 2. the write path: no lock, no hash ────────────────────────────────────────────────────────

-- A table whose rows carry no tenant_id names the parent that does, as the trigger's argument:
--   create trigger x_audit after insert or update or delete on public.x
--     for each row execute function app.tg_audit_row('campus');
create or replace function app.fn_audit_tenant_via(p_via text, p_row jsonb)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tenant uuid;
begin
  case p_via
    when 'campus' then
      select c.tenant_id into v_tenant from public.campus c where c.id = nullif(p_row ->> 'campus_id', '')::uuid;
    when 'staff' then
      select s.tenant_id into v_tenant from public.staff s where s.id = nullif(p_row ->> 'staff_id', '')::uuid;
    when 'role' then
      select r.tenant_id into v_tenant from public.role r where r.id = nullif(p_row ->> 'role_id', '')::uuid;
    when 'fee_structure' then
      select f.tenant_id into v_tenant from public.fee_structure f where f.id = nullif(p_row ->> 'structure_id', '')::uuid;
    when 'staff_contract' then
      select k.tenant_id into v_tenant from public.staff_contract k where k.id = nullif(p_row ->> 'contract_id', '')::uuid;
    else
      raise exception 'AUDIT_PARENT_UNKNOWN: %', p_via using errcode = '22023';
  end case;
  return v_tenant;
end;
$$;
revoke execute on function app.fn_audit_tenant_via(text, jsonb) from public, anon, authenticated;

create or replace function app.tg_audit_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- The row as JSON, built once. (It used to be built again for every field read.)
  v_new         jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_old         jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_row         jsonb;
  v_tenant_id   uuid;
  v_campus_id   uuid;
  v_row_id      uuid;
  v_changed     text[];
  v_before      jsonb;
  v_after       jsonb;
  v_redacted    text[];
  v_actor_role  public.app_role;
  v_imp         jsonb;
  v_effective   uuid;
  v_session     uuid;
begin
  v_row := coalesce(v_new, v_old);

  v_tenant_id := coalesce(
    (v_new ->> 'tenant_id')::uuid,
    (v_old ->> 'tenant_id')::uuid,
    case when tg_table_name = 'tenant' then (v_row ->> 'id')::uuid end
  );
  if v_tenant_id is null and tg_nargs > 0 then
    v_tenant_id := app.fn_audit_tenant_via(tg_argv[0], v_row);
  end if;

  -- No school to attribute the change to: a platform-wide row, or a child whose parent is
  -- already gone (a cascade). audit_log.tenant_id is NOT NULL.
  if v_tenant_id is null then
    return coalesce(new, old);
  end if;

  v_campus_id := coalesce(
    (v_new ->> 'campus_id')::uuid,
    (v_old ->> 'campus_id')::uuid,
    case when tg_table_name = 'campus' then (v_row ->> 'id')::uuid end
  );
  v_row_id := coalesce(
    (v_new ->> 'id')::uuid, (v_old ->> 'id')::uuid,
    (v_new ->> 'user_id')::uuid, (v_old ->> 'user_id')::uuid
  );

  if tg_op = 'UPDATE' then
    select array_agg(key) into v_changed
      from jsonb_each(v_new)
     where v_new -> key is distinct from v_old -> key;
  end if;

  select array_agg(column_name) into v_redacted
    from public.audit_redacted_column where table_name = tg_table_name;

  v_before := v_old;
  v_after  := v_new;

  -- A redacted column shows that it had a value and that the value changed (changed_columns),
  -- never the value. An empty value stays empty: "was cleared" and "was never filled in" are
  -- worth seeing and reveal nothing.
  if v_redacted is not null then
    if v_before is not null then
      select jsonb_object_agg(t.k, case when t.k = any(v_redacted) and t.v <> 'null'::jsonb then to_jsonb('[redacted]'::text) else t.v end)
        into v_before from jsonb_each(v_before) as t(k, v);
    end if;
    if v_after is not null then
      select jsonb_object_agg(t.k, case when t.k = any(v_redacted) and t.v <> 'null'::jsonb then to_jsonb('[redacted]'::text) else t.v end)
        into v_after from jsonb_each(v_after) as t(k, v);
    end if;
  end if;

  v_actor_role := nullif(app.auth_role(), 'none')::public.app_role;

  -- FR-A16 AC5. actor_user_id is auth.uid() exactly as before and is the real
  -- support engineer, because the overlay never rewrites sub; the impersonated
  -- user is recorded alongside it, never instead of it.
  v_imp := app.auth_impersonation();
  if v_imp is not null then
    v_effective := nullif(v_imp ->> 'sub', '')::uuid;
    v_session   := nullif(v_imp ->> 'sid', '')::uuid;

    -- The wall-clock deadline, on the WRITE path. app.auth_tenant_id()
    -- re-checks it on every RLS-mediated request, but almost every write in
    -- this schema goes through a SECURITY DEFINER RPC, and SECURITY DEFINER
    -- owned by postgres bypasses RLS. This trigger is already on every
    -- audited table, so it is the one place an expired or revoked session
    -- cannot get past, whatever the caller and whether or not the sweep has
    -- run. The two impersonation tables are exempt because ENDING a session is
    -- itself an UPDATE on one of them.
    if tg_table_name not in ('impersonation_session', 'impersonation_consent') then
      perform app.assert_impersonation_live();
    end if;
  end if;

  -- The row is written and nothing else: no lock and no look at the previous row.
  -- app.seal_audit_chain() links it into the school's chain within about a minute.
  insert into public.audit_log (
    tenant_id, campus_id, occurred_at, actor_user_id, actor_role, action, table_name, row_id,
    before, after, changed_columns,
    effective_actor_user_id, impersonation_session_id
  ) values (
    v_tenant_id, v_campus_id, clock_timestamp(), (select auth.uid()), v_actor_role,
    lower(tg_op)::public.audit_action, tg_table_name, v_row_id,
    v_before, v_after, v_changed,
    v_effective, v_session
  );

  -- FR-A16 AC6's write count, taken here because this trigger is already on
  -- every audited table in the schema. Skipped for impersonation_session
  -- itself: the bump is an UPDATE on that table, which re-enters this trigger.
  if v_session is not null and tg_table_name <> 'impersonation_session' then
    update public.impersonation_session
       set write_count = write_count + 1
     where id = v_session and ended_at is null;
  end if;

  return coalesce(new, old);
end;
$$;

-- The refused-delete record of the certificate register: same change, a plain insert.
create or replace function app.log_certificate_register_denial(p_detail jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id uuid := app.auth_tenant_id();
begin
  -- No JWT means no tenant to attribute the attempt to, and audit_log's
  -- tenant_id is NOT NULL. A caller with no claims is service_role or a
  -- superuser reaching the row trigger, which refuses loudly regardless.
  if v_tenant_id is null then
    return;
  end if;

  insert into public.audit_log (
    tenant_id, campus_id, occurred_at, actor_user_id, actor_role, action, table_name, row_id, before
  ) values (
    v_tenant_id, null, clock_timestamp(), (select auth.uid()), nullif(app.auth_role(), 'none')::public.app_role,
    'delete', 'certificate_issue', null, p_detail
  );
end;
$$;

-- ── 3. the audit log is append-only ────────────────────────────────────────────────────────────

-- Every row starts out waiting, whoever writes it and whatever they supply: a position or a hash
-- can only come from the linker.
create or replace function app.tg_audit_log_starts_unlinked()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.prev_hash := null;
  new.row_hash := null;
  new.chain_seq := null;
  return new;
end;
$$;

-- The one change a row may ever see: being linked, once. Its content cannot change with it.
create or replace function app.tg_audit_log_seal_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.chain_seq is not null
     or new.chain_seq is null
     or new.row_hash is null
     or (to_jsonb(new) - array['prev_hash', 'row_hash', 'chain_seq']) is distinct from (to_jsonb(old) - array['prev_hash', 'row_hash', 'chain_seq']) then
    raise exception 'AUDIT_LOG_IS_APPEND_ONLY' using errcode = '42501',
      hint = 'An audit row can be linked into the chain once and never changed.';
  end if;
  return new;
end;
$$;

revoke execute on function app.tg_audit_log_starts_unlinked() from public, anon, authenticated;
revoke execute on function app.tg_audit_log_seal_only() from public, anon, authenticated;

drop trigger if exists audit_log_starts_unlinked on public.audit_log;
create trigger audit_log_starts_unlinked before insert on public.audit_log
  for each row execute function app.tg_audit_log_starts_unlinked();

drop trigger if exists audit_log_seal_only on public.audit_log;
create trigger audit_log_seal_only before update on public.audit_log
  for each row execute function app.tg_audit_log_seal_only();

-- Deleting was closed to signed-in users by their grants only. The app's server key holds every
-- grant, so it could delete audit rows, and a row deleted before it was linked left no gap for
-- the check to find. Nothing in the app deletes audit rows; now nothing can.
create or replace function app.tg_audit_log_no_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'AUDIT_LOG_IS_APPEND_ONLY' using errcode = '42501',
    hint = 'Audit rows are never deleted.';
end;
$$;
revoke execute on function app.tg_audit_log_no_delete() from public, anon, authenticated;

drop trigger if exists audit_log_no_delete on public.audit_log;
create trigger audit_log_no_delete before delete on public.audit_log
  for each row execute function app.tg_audit_log_no_delete();

-- ── 4. the linker ──────────────────────────────────────────────────────────────────────────────

-- Links waiting rows into each school's chain. Safe to run at any time and from several places:
-- a school that another run is working on is skipped. Returns the number of rows linked.
--
-- One run links at most p_max_rows rows in all, so its length does not depend on how much is
-- waiting; what is left is taken by the next run, a minute later. The school that has waited
-- longest since it was last served goes first.
create or replace function app.seal_audit_chain(p_tenant_id uuid default null, p_max_rows int default 50000)
returns bigint
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  v_tenant   uuid;
  v_state    app.audit_chain_state%rowtype;
  r          record;
  v_hash     text;
  v_old_ok   boolean;
  v_reason   text;
  v_linked   bigint;
  v_total    bigint := 0;
begin
  for v_tenant in
    select t.id from public.tenant t
      left join app.audit_chain_state s on s.tenant_id = t.id
     where (p_tenant_id is null or t.id = p_tenant_id)
       and exists (select 1 from public.audit_log a where a.tenant_id = t.id and a.chain_seq is null)
     order by s.updated_at nulls first, t.id
  loop
    exit when v_total >= p_max_rows;
    insert into app.audit_chain_state (tenant_id) values (v_tenant) on conflict (tenant_id) do nothing;
    select * into v_state from app.audit_chain_state s where s.tenant_id = v_tenant for update skip locked;
    continue when not found;  -- another run has this school

    v_linked := 0;
    for r in
      select a.id, a.campus_id, a.occurred_at, a.actor_user_id, a.actor_role, a.action, a.table_name, a.row_id,
             a.before, a.after, a.changed_columns, a.prev_hash, a.row_hash,
             a.effective_actor_user_id, a.impersonation_session_id
        from public.audit_log a
       where a.tenant_id = v_tenant and a.chain_seq is null
       order by a.occurred_at, a.id
       limit greatest(p_max_rows - v_total, 1)
    loop
      -- A row that already carries a hash was written by the old trigger. Before it is given
      -- its place in the new chain, its old link is checked: its hash must match its own
      -- content, and it must point at the old row before it (or at nothing: the old chain
      -- restarted after every directly written row). The old hash was computed in the session's
      -- time zone, which was UTC before 20260806001300 and Pakistan time after.
      if r.row_hash is not null then
        v_state.old_rows_checked := v_state.old_rows_checked + 1;
        v_old_ok := r.row_hash = app.fn_audit_row_hash(
          r.prev_hash, v_tenant, r.campus_id, r.occurred_at, r.actor_user_id, r.actor_role::text, r.action::text,
          r.table_name, r.row_id, r.before, r.after, r.changed_columns, r.effective_actor_user_id, r.impersonation_session_id);
        if not v_old_ok then
          perform set_config('TimeZone', 'Asia/Karachi', true);
          v_old_ok := r.row_hash = app.fn_audit_row_hash(
            r.prev_hash, v_tenant, r.campus_id, r.occurred_at, r.actor_user_id, r.actor_role::text, r.action::text,
            r.table_name, r.row_id, r.before, r.after, r.changed_columns, r.effective_actor_user_id, r.impersonation_session_id);
          perform set_config('TimeZone', 'UTC', true);
        end if;

        v_reason := case
          when not v_old_ok then 'its content does not match the hash it was written with'
          when r.prev_hash is not null and r.prev_hash is distinct from v_state.old_chain_hash
            then 'it points at an earlier row that is no longer there'
        end;
        if v_reason is not null then
          v_state.old_rows_flagged := v_state.old_rows_flagged + 1;
          -- The first few are recorded one by one; the count carries the rest.
          if v_state.old_rows_flagged <= 20 then
            insert into public.audit_chain_verification (tenant_id, status, rows_checked, broken_audit_log_id, broken_occurred_at, broken_reason)
            values (v_tenant, 'broken', v_state.old_rows_checked, r.id, r.occurred_at,
                    'Found while moving an older row into the rebuilt chain: ' || v_reason);
          end if;
        end if;
        v_state.old_chain_hash := r.row_hash;
      end if;

      v_hash := app.fn_audit_row_hash(
        v_state.last_hash, v_tenant, r.campus_id, r.occurred_at, r.actor_user_id, r.actor_role::text, r.action::text,
        r.table_name, r.row_id, r.before, r.after, r.changed_columns, r.effective_actor_user_id, r.impersonation_session_id);

      update public.audit_log
         set prev_hash = v_state.last_hash, row_hash = v_hash, chain_seq = v_state.last_seq + 1
       where id = r.id and occurred_at = r.occurred_at;

      v_state.last_seq := v_state.last_seq + 1;
      v_state.last_hash := v_hash;
      v_linked := v_linked + 1;
    end loop;

    update app.audit_chain_state
       set last_seq = v_state.last_seq, last_hash = v_state.last_hash, old_chain_hash = v_state.old_chain_hash,
           old_rows_checked = v_state.old_rows_checked, old_rows_flagged = v_state.old_rows_flagged,
           updated_at = clock_timestamp()
     where tenant_id = v_tenant;
    v_total := v_total + v_linked;
  end loop;

  return v_total;
end;
$$;
revoke execute on function app.seal_audit_chain(uuid, int) from public, anon, authenticated;
grant execute on function app.seal_audit_chain(uuid, int) to service_role;

-- The same, reachable through the API with the service key only: the fallback for a database
-- whose scheduler is off (/api/internal/audit/seal, called by the hosting plan's daily cron).
-- A call through the API may run for 8 seconds, so the route asks for small batches and repeats.
create or replace function public.seal_audit_chain_now(p_max_rows int default 5000)
returns bigint
language sql
security definer
set search_path = ''
as $$ select app.seal_audit_chain(null, p_max_rows); $$;
revoke execute on function public.seal_audit_chain_now(int) from public, anon, authenticated;
grant execute on function public.seal_audit_chain_now(int) to service_role;

-- ── 5. the check ───────────────────────────────────────────────────────────────────────────────

-- Walks one school's chain from where the previous slice stopped, for at most p_max_rows rows
-- (null: to the end). o_walked is the number of rows walked. When the walk reaches the end of
-- the chain or a break, the result is written to audit_chain_verification (o_result is its id)
-- and the next walk starts from the top; otherwise the position is remembered for the next slice.
--
-- The school's chain is held still for the length of the calling statement (the linker skips a
-- school that is held).
create or replace function app.check_audit_chain_slice(p_tenant_id uuid, p_max_rows bigint, out o_walked bigint, out o_result uuid)
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  v_state   app.audit_chain_state%rowtype;
  r         record;
  v_seq     bigint;
  v_prev    text;
  v_hash    text;
  v_sig     text;
  v_more    boolean := false;
  v_reason  text;
  v_bad_id  uuid;
  v_bad_at  timestamptz;
  v_bad_seq bigint;
  v_waiting bigint;
begin
  o_walked := 0;
  select * into v_state from app.audit_chain_state s where s.tenant_id = p_tenant_id for update;
  if not found then
    return;
  end if;
  v_seq := v_state.check_seq;
  v_prev := v_state.check_hash;

  -- One row more than the slice is read: a second row at the position the slice ends on (a
  -- forged row) must not slip between two slices.
  for r in
    select a.id, a.campus_id, a.occurred_at, a.actor_user_id, a.actor_role, a.action, a.table_name, a.row_id,
           a.before, a.after, a.changed_columns, a.prev_hash, a.row_hash, a.chain_seq,
           a.effective_actor_user_id, a.impersonation_session_id
      from public.audit_log a
     where a.tenant_id = p_tenant_id and a.chain_seq > v_state.check_seq
     order by a.chain_seq, a.occurred_at, a.id
     limit p_max_rows + 1
  loop
    if p_max_rows is not null and o_walked >= p_max_rows and r.chain_seq > v_seq then
      v_more := true;
      exit;
    end if;
    o_walked := o_walked + 1;

    v_hash := app.fn_audit_row_hash(
      v_prev, p_tenant_id, r.campus_id, r.occurred_at, r.actor_user_id, r.actor_role::text, r.action::text,
      r.table_name, r.row_id, r.before, r.after, r.changed_columns, r.effective_actor_user_id, r.impersonation_session_id);

    if r.chain_seq = v_seq + 1 and r.prev_hash is not distinct from v_prev and r.row_hash is not distinct from v_hash then
      v_seq := r.chain_seq;
      v_prev := r.row_hash;
      continue;
    end if;

    -- This row does not fit. The signature pins down this break and no other: the chain before
    -- it, the row, where it claims to sit, the hashes it carries and what its content hashes to.
    v_sig := encode(sha256(convert_to(concat_ws('|',
      v_seq, coalesce(v_prev, ''), r.id, r.chain_seq, coalesce(r.prev_hash, ''), coalesce(r.row_hash, ''), v_hash), 'UTF8')), 'hex');

    if exists (select 1 from app.audit_chain_known_break k where k.tenant_id = p_tenant_id and k.signature = v_sig) then
      -- Looked into and acknowledged: carry on from this row. (A second row at a taken position
      -- is stepped over; the chain carries on from the first.)
      if r.chain_seq > v_seq then
        v_seq := r.chain_seq;
        v_prev := r.row_hash;
      end if;
      continue;
    end if;

    v_reason := case
      when r.chain_seq > v_seq + 1 then
        format('%s row(s) are missing from the chain before this one (positions %s to %s)', r.chain_seq - v_seq - 1, v_seq + 1, r.chain_seq - 1)
      when r.chain_seq <> v_seq + 1 then
        format('two rows claim position %s in the chain', r.chain_seq)
      when r.prev_hash is distinct from v_prev then 'prev_hash does not match the preceding row''s row_hash'
      else 'row_hash does not match this row''s own stored fields'
    end;
    v_bad_id := r.id;
    v_bad_at := r.occurred_at;
    v_bad_seq := r.chain_seq;
    exit;
  end loop;

  if v_reason is null and v_more then
    update app.audit_chain_state
       set check_seq = v_seq, check_hash = v_prev, check_rows = v_state.check_rows + o_walked,
           check_started_at = coalesce(check_started_at, clock_timestamp())
     where tenant_id = p_tenant_id;
    return;
  end if;

  -- Rows removed from the end leave the rest of the chain intact; only the linker's own record
  -- of where the chain ends shows it.
  if v_reason is null and (v_seq <> v_state.last_seq or v_prev is distinct from v_state.last_hash) then
    v_reason := format('the chain ends at position %s but %s rows were linked: rows are missing from the end', v_seq, v_state.last_seq);
    v_bad_seq := v_seq;
    v_sig := null;
  end if;

  select count(*) into v_waiting from public.audit_log a where a.tenant_id = p_tenant_id and a.chain_seq is null;

  insert into public.audit_chain_verification (
    tenant_id, status, rows_checked, rows_waiting, broken_audit_log_id, broken_occurred_at, broken_reason, broken_chain_seq, broken_signature
  ) values (
    p_tenant_id, case when v_reason is null then 'ok' else 'broken' end::public.audit_chain_status,
    v_state.check_rows + o_walked, v_waiting, v_bad_id, v_bad_at, v_reason,
    case when v_reason is not null then v_bad_seq end, case when v_reason is not null then v_sig end
  ) returning id into o_result;

  update app.audit_chain_state
     set check_seq = 0, check_hash = null, check_rows = 0, check_started_at = null, checked_at = clock_timestamp()
   where tenant_id = p_tenant_id;
end;
$$;
revoke execute on function app.check_audit_chain_slice(uuid, bigint) from public, anon, authenticated;

-- The nightly check. One run walks at most p_max_rows rows in all: it carries on the walks that
-- are under way, then starts one for every school whose last finished walk is more than twelve
-- hours old. A log too long for one run is finished by the next ones. Returns the rows walked.
create or replace function app.check_audit_chain(p_max_rows int default 500000)
returns bigint
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  v_tenant uuid;
  v_walked bigint;
  v_total  bigint := 0;
begin
  for v_tenant in
    select s.tenant_id from app.audit_chain_state s
     where s.check_started_at is not null or s.checked_at is null or s.checked_at < clock_timestamp() - interval '12 hours'
     order by (s.check_started_at is not null) desc, s.checked_at nulls first, s.tenant_id
  loop
    exit when v_total >= p_max_rows;
    perform 1 from app.audit_chain_state s where s.tenant_id = v_tenant for update skip locked;
    continue when not found;  -- the linker, or another check, has this school
    select w.o_walked into v_walked from app.check_audit_chain_slice(v_tenant, greatest(p_max_rows - v_total, 1)) w;
    v_total := v_total + v_walked;
  end loop;
  return v_total;
end;
$$;
revoke execute on function app.check_audit_chain(int) from public, anon, authenticated;
grant execute on function app.check_audit_chain(int) to service_role;

-- "Check this school now, all of it" (every school when called by the database itself with no
-- argument). Links what is waiting, then walks the whole chain in one go, however long it is:
-- for a long log run it from a direct database connection, not through the API.
create or replace function public.run_audit_chain_verification(p_tenant_id uuid default null)
returns setof public.audit_chain_verification
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  v_caller_tenant uuid := app.auth_tenant_id();
  v_tenant        uuid;
  v_result        uuid;
begin
  if v_caller_tenant is not null then
    if app.auth_role() not in ('super_admin', 'owner') then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    p_tenant_id := v_caller_tenant;
  end if;

  for v_tenant in
    select t.id from public.tenant t where p_tenant_id is null or t.id = p_tenant_id order by t.id
  loop
    perform app.seal_audit_chain(v_tenant, 200000);
    insert into app.audit_chain_state (tenant_id) values (v_tenant) on conflict (tenant_id) do nothing;
    -- From the top, whatever a nightly walk had reached. This also holds the chain still.
    update app.audit_chain_state
       set check_seq = 0, check_hash = null, check_rows = 0, check_started_at = null
     where tenant_id = v_tenant;
    select w.o_result into v_result from app.check_audit_chain_slice(v_tenant, null) w;
    return query select c.* from public.audit_chain_verification c where c.id = v_result;
  end loop;
  return;
end;
$$;

-- Records that the latest break in a school's chain was looked into, with what was found. From
-- then on the check carries on past exactly that break; anything else is still reported.
-- For the database owner only (SQL editor): see docs/audit-log.md, "When the check fails".
create or replace function public.acknowledge_audit_chain_break(p_tenant_id uuid, p_note text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state app.audit_chain_state%rowtype;
  v       public.audit_chain_verification%rowtype;
  v_end   record;
begin
  if coalesce(btrim(p_note), '') = '' then
    raise exception 'NOTE_REQUIRED' using errcode = '22023', hint = 'Say what was found and what was done about it.';
  end if;

  select * into v_state from app.audit_chain_state s where s.tenant_id = p_tenant_id for update;
  select * into v from public.audit_chain_verification c where c.tenant_id = p_tenant_id order by c.run_at desc, c.id desc limit 1;
  if v.id is null or v.status <> 'broken' then
    raise exception 'NOTHING_TO_ACKNOWLEDGE' using errcode = 'P0002', hint = 'The latest check of this school did not fail.';
  end if;
  if exists (select 1 from app.audit_chain_known_break k where k.verification_id = v.id) then
    raise exception 'ALREADY_ACKNOWLEDGED' using errcode = '23505';
  end if;

  if v.broken_audit_log_id is null then
    -- Rows are missing from the end. The chain carries on from where it really ends, so the
    -- next row to be linked follows the last one that is still there.
    select a.chain_seq, a.row_hash into v_end
      from public.audit_log a
     where a.tenant_id = p_tenant_id and a.chain_seq is not null
     order by a.chain_seq desc, a.occurred_at desc, a.id desc
     limit 1;
    if coalesce(v_end.chain_seq, 0) >= v_state.last_seq then
      raise exception 'CHAIN_MOVED_ON' using errcode = '55000',
        hint = 'Rows were linked after that check. Run the check again and acknowledge what it reports.';
    end if;
    update app.audit_chain_state
       set last_seq = coalesce(v_end.chain_seq, 0), last_hash = v_end.row_hash, updated_at = clock_timestamp()
     where tenant_id = p_tenant_id;
  end if;

  insert into app.audit_chain_known_break (tenant_id, verification_id, signature, note)
  values (p_tenant_id, v.id, v.broken_signature, btrim(p_note));

  -- The next check starts from the top.
  update app.audit_chain_state
     set check_seq = 0, check_hash = null, check_rows = 0, check_started_at = null, checked_at = null
   where tenant_id = p_tenant_id;

  return 'Recorded. The next check of this school starts from the top and carries on past this break.';
end;
$$;
revoke execute on function public.acknowledge_audit_chain_break(uuid, text) from public, anon, authenticated, service_role;

-- ── 6. something for the alert to ask ──────────────────────────────────────────────────────────

-- What /api/internal/health/watch reads. One row per problem; no rows means all is well.
--   broken:  the latest check of a school found a changed or missing row, and nobody has
--            acknowledged it yet
--   waiting: rows have been waiting to be linked for more than half an hour and the linker has
--            not served that school in that time (it is not running)
create or replace function public.audit_chain_health()
returns table (problem text, tenant_id uuid, detail text)
language sql
stable
security definer
set search_path = ''
as $$
  select 'broken'::text, v.tenant_id, coalesce(v.broken_reason, 'the chain check failed')
    from (
      select distinct on (c.tenant_id) c.id, c.tenant_id, c.status, c.broken_reason
        from public.audit_chain_verification c
       order by c.tenant_id, c.run_at desc, c.id desc
    ) v
   where v.status = 'broken'
     and not exists (select 1 from app.audit_chain_known_break k where k.verification_id = v.id)
  union all
  select 'waiting'::text, w.tenant_id, w.n || ' audit rows waiting since ' || to_char(w.oldest at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC'
    from (
      select a.tenant_id, count(*) as n, min(a.occurred_at) as oldest
        from public.audit_log a
       where a.chain_seq is null and a.occurred_at < now() - interval '30 minutes'
       group by a.tenant_id
    ) w
    left join app.audit_chain_state s on s.tenant_id = w.tenant_id
   where s.updated_at is null or s.updated_at < now() - interval '30 minutes';
$$;
revoke execute on function public.audit_chain_health() from public, anon, authenticated;
grant execute on function public.audit_chain_health() to service_role;

-- ── 7. schedule ────────────────────────────────────────────────────────────────────────────────

-- Every school that already has audit rows gets its place in the linker's queue now, so the
-- half hour the "waiting" alert allows starts at this migration and not at the age of the rows.
insert into app.audit_chain_state (tenant_id)
select t.id from public.tenant t
 where exists (select 1 from public.audit_log a where a.tenant_id = t.id)
on conflict (tenant_id) do nothing;

-- The check runs through the night in Pakistan (19:00 to 23:50 UTC is 00:00 to 04:50 there).
insert into app.scheduled_job (jobname, schedule, command, purpose, effect) values
  ('audit_chain_seal', '* * * * *', 'select app.seal_audit_chain();',
   'Links new audit log rows into each school''s tamper-evident chain', 'refresh'),
  ('audit_chain_verify', '*/10 19-23 * * *', 'select app.check_audit_chain();',
   'Checks every school''s audit chain for changed or missing rows, a slice at a time', 'refresh')
on conflict (jobname) do update
  set schedule = excluded.schedule, command = excluded.command, purpose = excluded.purpose,
      effect = excluded.effect, updated_at = clock_timestamp();

select * from app.ensure_schedules();
