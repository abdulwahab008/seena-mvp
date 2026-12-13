-- Audit step 0.1: circular audiences, income-tax slabs, template publishing and four messaging
-- report views no longer cross from one school to another.
--
-- What was wrong (ids are from ACADEMY_AUDIT.md):
--  SEC-01  get_circular_targeted_guardians returned the names and phone numbers of a circular's
--          parents to any signed-in user of any school who knew or guessed the circular id.
--  SEC-02  circular_audience and circular_attachment have no school column and their policies only
--          checked "is a staff role", so staff of one school could read, delete and insert another
--          school's rows; circular_audience was also readable by every signed-in user.
--  SEC-03  tax_slab and tax_slab_version are one global table each, and any school's owner could
--          rewrite them for every school.
--  SEC-08  publish_template_version could be run signed out and published any school's draft.
--  SEC-10  mark_circular_read accepted any guardian id, so a read receipt could be forged.
--  SEC-14  comm_cost_ledger, v_campaign_cost, v_campaign_delivery_stats and v_monthly_comm_spend
--          ran with their owner's rights and were readable signed out.

-- ── who may act as staff on a circular ────────────────────────────────────────────────────────
-- The same rule as the circular_staff_all policy on public.circular, for the child tables that
-- have no school or campus column of their own.
create or replace function app.fn_circular_staff_scope(p_circular_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.circular c
     where c.id = p_circular_id
       and c.tenant_id = app.auth_tenant_id()
       and app.auth_role() not in ('parent', 'student', 'none')
       and (
         app.auth_role() in ('super_admin', 'owner')
         or c.campus_id is null
         or c.campus_id = any (app.auth_campus_ids())
       )
  );
$$;

create or replace function app.fn_segment_in_my_school(p_segment_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.message_segment ms
     where ms.id = p_segment_id
       and ms.tenant_id = app.auth_tenant_id()
  );
$$;

-- A caller that is not a school session at all: the service role, cron, or a direct database
-- connection. Signed-out and signed-in-without-a-school callers are neither.
create or replace function app.fn_is_backend_session()
returns boolean
language sql
stable
set search_path = ''
as $$
  select app.auth_tenant_id() is null
     and (
       coalesce(auth.role(), '') = 'service_role'
       or (coalesce(auth.role(), '') = '' and session_user in ('postgres', 'supabase_admin'))
     );
$$;

revoke all on function app.fn_circular_staff_scope(uuid) from public, anon;
revoke all on function app.fn_segment_in_my_school(uuid) from public, anon;
revoke all on function app.fn_is_backend_session() from public, anon;
grant execute on function app.fn_circular_staff_scope(uuid) to authenticated, service_role;
grant execute on function app.fn_segment_in_my_school(uuid) to authenticated, service_role;
grant execute on function app.fn_is_backend_session() to authenticated, service_role;

-- ── SEC-02: circular_audience and circular_attachment follow their circular ───────────────────
drop policy if exists circular_audience_parent_read on public.circular_audience;
drop policy if exists circular_audience_staff_all on public.circular_audience;
create policy circular_audience_staff_all on public.circular_audience
  for all to authenticated
  using (app.fn_circular_staff_scope(circular_id))
  with check (app.fn_circular_staff_scope(circular_id) and app.fn_segment_in_my_school(segment_id));

drop policy if exists circular_attachment_staff_all on public.circular_attachment;
create policy circular_attachment_staff_all on public.circular_attachment
  for all to authenticated
  using (app.fn_circular_staff_scope(circular_id))
  with check (app.fn_circular_staff_scope(circular_id));

-- A parent sees the attachments of exactly the circulars the parent can see: the sub-select runs
-- under the caller's own row rules on public.circular (published, in date, addressed to a child).
drop policy if exists circular_attachment_parent_read on public.circular_attachment;
create policy circular_attachment_parent_read on public.circular_attachment
  for select to authenticated
  using (exists (select 1 from public.circular c where c.id = circular_attachment.circular_id));

revoke all on public.circular_audience from anon;
revoke all on public.circular_attachment from anon;

-- ── SEC-01: the audience of a circular is for that school's staff only ────────────────────────
create or replace function public.get_circular_targeted_guardians(p_circular_id uuid)
returns table(guardian_id uuid, tenant_id uuid, campus_id uuid, guardian_name text, phone_e164 text, alt_phone text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not (app.fn_circular_staff_scope(p_circular_id) or app.fn_is_backend_session()) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  return query
  with circ as (
    select c.id, c.tenant_id, c.campus_id,
           exists (select 1 from public.circular_audience ca where ca.circular_id = c.id) as has_audience
      from public.circular c
     where c.id = p_circular_id
  )
  select distinct
    g.id,
    g.tenant_id,
    s.campus_id,
    g.name_en,
    g.phone_e164,
    g.alt_phone
  from circ
  cross join public.guardian g
  join public.student_guardian sg on sg.guardian_id = g.id and sg.to_date is null
  join public.student s on s.id = sg.student_id and s.status = 'active'
  where g.tenant_id = circ.tenant_id
    and (circ.campus_id is null or s.campus_id = circ.campus_id)
    and (
      -- Broadcast circular: all guardians with active students in the school or campus
      not circ.has_audience
      or
      -- Targeted circular: the guardian has an active child matching one of the segments
      exists (
        select 1
          from public.circular_audience ca
         where ca.circular_id = circ.id
           and public.student_matches_segment(s.id, ca.segment_id)
      )
    );
end;
$$;

revoke all on function public.get_circular_targeted_guardians(uuid) from public, anon;
grant execute on function public.get_circular_targeted_guardians(uuid) to authenticated, service_role;

-- ── SEC-10: a read receipt is written by the guardian, or by the office on the guardian's behalf ─
create or replace function public.mark_circular_read(p_circular_id uuid, p_guardian_id uuid default null)
returns public.circular_read_receipt
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_guardian_id uuid;
  v_guardian_user uuid;
  v_tenant_id uuid;
  v_circular_tenant uuid;
  v_receipt public.circular_read_receipt;
begin
  if p_guardian_id is not null then
    select g.id, g.tenant_id, g.auth_user_id
      into v_guardian_id, v_tenant_id, v_guardian_user
      from public.guardian g
     where g.id = p_guardian_id;
  else
    select g.id, g.tenant_id, g.auth_user_id
      into v_guardian_id, v_tenant_id, v_guardian_user
      from public.guardian g
     where g.auth_user_id = (select auth.uid())
     limit 1;
  end if;

  if v_guardian_id is null then
    raise exception 'GUARDIAN_NOT_FOUND: No guardian profile associated with current session.'
      using errcode = 'P0002';
  end if;

  -- Someone else's receipt: only office staff of the guardian's own school, or the back end.
  if (select auth.uid()) is null or v_guardian_user is distinct from (select auth.uid()) then
    if not (
      app.fn_is_backend_session()
      or (app.auth_tenant_id() = v_tenant_id and app.auth_role() in ('super_admin', 'owner', 'principal'))
    ) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  end if;

  select c.tenant_id into v_circular_tenant from public.circular c where c.id = p_circular_id;
  if v_circular_tenant is null then
    raise exception 'CIRCULAR_NOT_FOUND: Circular % does not exist', p_circular_id using errcode = 'P0002';
  end if;
  if v_circular_tenant <> v_tenant_id then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  -- ON CONFLICT DO NOTHING keeps the first read time
  insert into public.circular_read_receipt (tenant_id, circular_id, guardian_id, first_read_at)
  values (v_tenant_id, p_circular_id, v_guardian_id, clock_timestamp())
  on conflict (circular_id, guardian_id) do nothing
  returning * into v_receipt;

  if v_receipt.id is null then
    select * into v_receipt
      from public.circular_read_receipt
     where circular_id = p_circular_id
       and guardian_id = v_guardian_id;
  end if;

  return v_receipt;
end;
$$;

revoke all on function public.mark_circular_read(uuid, uuid) from public, anon;
grant execute on function public.mark_circular_read(uuid, uuid) to authenticated, service_role;

-- ── SEC-03: income-tax slabs are reference data; schools read them and never write them ───────
-- The app only reads these tables (Payroll > Tax slabs). New tax years are published by a
-- migration or by the service role.
drop policy if exists tax_slab_write on public.tax_slab;
drop policy if exists tax_slab_version_write on public.tax_slab_version;
revoke insert, update, delete, truncate, references, trigger on public.tax_slab from anon, authenticated;
revoke insert, update, delete, truncate, references, trigger on public.tax_slab_version from anon, authenticated;
revoke select on public.tax_slab from anon;
revoke select on public.tax_slab_version from anon;

-- ── SEC-08: publishing a message template ─────────────────────────────────────────────────────
-- A school session may only touch its own templates. Used by publish (a write, staff who may edit
-- templates only) and by the two read helpers the Template Library calls.
create or replace function app.fn_template_version_assert_school(p_version_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tenant uuid;
begin
  if app.auth_tenant_id() is null then
    return; -- the back end, or a helper called before a school session exists; nothing to compare
  end if;
  select t.tenant_id into v_tenant
    from public.message_template_version v
    join public.message_template t on t.id = v.template_id
   where v.id = p_version_id;
  if v_tenant is not null and v_tenant <> app.auth_tenant_id() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
end;
$$;

revoke all on function app.fn_template_version_assert_school(uuid) from public, anon, authenticated;

create or replace function public.publish_template_version(p_version_id uuid)
returns public.message_template_version
language plpgsql
security definer
set search_path = 'public'
as $function$
declare
  v_version public.message_template_version;
  v_invalid_tokens text[];
begin
  select * into v_version from public.message_template_version where id = p_version_id;
  if not found then
    raise exception 'Template version % not found', p_version_id using errcode = 'P0002';
  end if;

  -- The caller's own school, and a role that may edit templates (the same roles as the row
  -- rules on message_template_version); or the back end.
  perform app.fn_comm_assert_tenant((select t.tenant_id from public.message_template t where t.id = v_version.template_id));
  if app.auth_tenant_id() is not null and app.auth_role() not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select array_agg(t) into v_invalid_tokens
  from public.validate_template_tokens(p_version_id) t;

  if v_invalid_tokens is not null and array_length(v_invalid_tokens, 1) > 0 then
    raise exception 'Cannot publish template version: unresolvable placeholder token(s): %',
      array_to_string(v_invalid_tokens, ', ')
      using errcode = '22023';
  end if;

  update public.message_template_version
  set is_published = true,
      published_at = coalesce(published_at, clock_timestamp()),
      published_by = coalesce(published_by, auth.uid())
  where id = p_version_id
  returning * into v_version;

  return v_version;
end;
$function$;

revoke all on function public.publish_template_version(uuid) from public, anon;
grant execute on function public.publish_template_version(uuid) to authenticated, service_role;

create or replace function public.validate_template_tokens(p_version_id uuid)
returns setof text
language plpgsql
security definer
set search_path = 'public'
as $function$
declare
  v_entity public.comm_recipient_type;
  v_body_en text;
  v_body_ur text;
  v_combined text;
begin
  perform app.fn_template_version_assert_school(p_version_id);

  select t.audience_entity, v.body_en, v.body_ur
  into v_entity, v_body_en, v_body_ur
  from public.message_template_version v
  join public.message_template t on t.id = v.template_id
  where v.id = p_version_id;

  if not found then
    raise exception 'Template version % not found', p_version_id using errcode = 'P0002';
  end if;

  v_combined := coalesce(v_body_en, '') || ' ' || coalesce(v_body_ur, '');

  return query
  with extracted as (
    select distinct (m)[1] as token
    from regexp_matches(v_combined, '\{\{([a-zA-Z0-9_]+)\}\}', 'g') as m
  )
  select e.token
  from extracted e
  where not exists (
    select 1
    from public.template_placeholder tp
    where tp.entity = v_entity
      and tp.token = e.token
  );
end;
$function$;

create or replace function public.render_template(p_version_id uuid, p_ctx jsonb, p_lang text default 'en'::text)
returns text
language plpgsql
security definer
set search_path = 'public'
as $function$
declare
  v_body text;
  v_rendered text;
  v_rec record;
  v_val text;
begin
  perform app.fn_template_version_assert_school(p_version_id);

  select
    case
      when p_lang = 'ur' and body_ur is not null and length(trim(body_ur)) > 0 then body_ur
      else body_en
    end
  into v_body
  from public.message_template_version
  where id = p_version_id;

  if not found then
    raise exception 'Template version % not found', p_version_id using errcode = 'P0002';
  end if;

  v_rendered := v_body;

  -- Extract all tokens and replace them
  for v_rec in
    select distinct (m)[1] as token
    from regexp_matches(v_body, '\{\{([a-zA-Z0-9_]+)\}\}', 'g') as m
  loop
    v_val := p_ctx->>v_rec.token;
    -- If rendering produces a null or empty value, reject to prevent sending a literal {{token}}
    if v_val is null or length(trim(v_val)) = 0 then
      raise exception 'Template rendering failed: token "{{%}}" is missing or null in context', v_rec.token
        using errcode = '22004';
    end if;

    v_rendered := replace(v_rendered, '{{' || v_rec.token || '}}', v_val);
  end loop;

  return v_rendered;
end;
$function$;

-- ── SEC-14: the four messaging report views run with the reader's own rights ──────────────────
alter view public.comm_cost_ledger set (security_invoker = true);
alter view public.v_campaign_cost set (security_invoker = true);
alter view public.v_campaign_delivery_stats set (security_invoker = true);
alter view public.v_monthly_comm_spend set (security_invoker = true);
revoke all on public.comm_cost_ledger from anon;
revoke all on public.v_campaign_cost from anon;
revoke all on public.v_campaign_delivery_stats from anon;
revoke all on public.v_monthly_comm_spend from anon;
