-- ============================================================================
-- Follow-up to audit fix SEC-05 (migration 20270105020000).
--
-- The guard that stops anyone but the owner recording an "adjustment" payment
-- asked app.auth_tenant_id() who was writing. Only signed-in users may run that
-- function, and a trigger runs as whoever writes the row, so every payment row
-- written by a back-end process using the service key was refused outright
-- ("permission denied for function auth_tenant_id"), whatever its mode. No page
-- of the app writes payments that way (they go through database functions,
-- which were unaffected), but two browser tests seed payments like this, and a
-- payment-gateway worker would too.
--
-- The guard now runs with the rights of its owner, so it can always ask the
-- question, and it only asks it for an adjustment. Its rule is unchanged:
--   * a signed-in user must be the owner (or super admin) and give a reason;
--   * a back-end process with no school in its session is let through.
--
-- app.fn_is_backend_session() had the same weakness when called directly by
-- the service key (its callers all run with owner rights, so nothing was
-- failing); it is given the same treatment so that it cannot bite later.
-- ============================================================================

create or replace function app.tg_adjustment_payment_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.mode = 'adjustment' then
    if app.auth_tenant_id() is not null then
      if app.auth_role() not in ('owner', 'super_admin') then
        raise exception 'FORBIDDEN' using errcode = '42501',
          detail = 'only the owner can record an adjustment payment';
      end if;
      if new.reference_no is null or length(btrim(new.reference_no)) < 10 then
        raise exception 'ADJUSTMENT_NEEDS_REASON' using errcode = '23514',
          hint = 'Write the reason for the adjustment in the reference, at least 10 characters.';
      end if;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function app.tg_adjustment_payment_guard() from public, anon, authenticated;

create or replace function app.fn_is_backend_session()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.auth_tenant_id() is null
     and (
       coalesce(auth.role(), '') = 'service_role'
       or (coalesce(auth.role(), '') = '' and session_user in ('postgres', 'supabase_admin'))
     );
$$;

revoke all on function app.fn_is_backend_session() from public, anon;
grant execute on function app.fn_is_backend_session() to authenticated, service_role;
