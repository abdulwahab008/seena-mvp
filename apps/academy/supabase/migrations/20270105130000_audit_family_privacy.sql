-- Audit step 1.16: family privacy.
--
-- What was wrong (ids are from ACADEMY_AUDIT.md):
--  PORTAL-01  One flag (student_guardian.portal_access) meant both "this parent has not linked
--             this child yet" and "the office has blocked this parent from this child". A blocked
--             parent could switch himself back on with "Link a child": GR number and six digits of
--             his own CNIC. The medical record function did not look at the flag at all.
--  AUTH-01    The invite preview, which anyone holding the link can call signed out, returned the
--             parent's full phone number. Activation checked only that the signed-in login carried
--             the parent's number, not that a code sent to that number had been entered.
--  PORTAL-02  A parent could read every guardian record of the campus (CNIC, phones, email). Any
--             member of staff could read every guardian's CNIC, and every family's father CNIC.
--  HR-02      The audit log showed a principal the before and after of salary, bank, loan and
--             payroll rows, which the principal cannot open anywhere else.

-- ── 1. "blocked by the office" is its own fact (PORTAL-01) ────────────────────────────────────
alter table public.student_guardian
  add column if not exists portal_blocked_at timestamptz,
  add column if not exists portal_blocked_by uuid;

comment on column public.student_guardian.portal_access is
  'Whether this guardian sees this child in the parent portal. False with portal_blocked_at empty: not linked yet (the parent can link the child himself). False with portal_blocked_at set: blocked by the office.';
comment on column public.student_guardian.portal_blocked_at is
  'Set when the office blocks this guardian from this child. Only the office can clear it (set_guardian_portal_access). While set, no claim or activation switches portal_access on.';

-- What the audit log knows about rows that are off today: if the last time the flag went off it
-- was a member of staff who did it, that was a block. A flag turned off by an activation (the
-- brothers and sisters of the claimed child) carries no staff role and stays "not linked yet".
with last_off as (
  select distinct on (a.after ->> 'student_id', a.after ->> 'guardian_id')
         (a.after ->> 'student_id')::uuid  as student_id,
         (a.after ->> 'guardian_id')::uuid as guardian_id,
         a.occurred_at,
         a.actor_user_id,
         a.actor_role::text as actor_role
    from public.audit_log a
   where a.table_name = 'student_guardian'
     and a.action = 'update'
     and a.changed_columns @> array['portal_access']
     and a.after ->> 'portal_access' = 'false'
   order by a.after ->> 'student_id', a.after ->> 'guardian_id', a.occurred_at desc
)
update public.student_guardian sg
   set portal_blocked_at = l.occurred_at,
       portal_blocked_by = l.actor_user_id
  from last_off l
 where sg.student_id = l.student_id
   and sg.guardian_id = l.guardian_id
   and not sg.portal_access
   and sg.portal_blocked_at is null
   and l.actor_role is not null
   and l.actor_role not in ('parent', 'student');

alter table public.student_guardian drop constraint if exists ck_student_guardian_blocked_is_off;
alter table public.student_guardian
  add constraint ck_student_guardian_blocked_is_off check (portal_blocked_at is null or not portal_access);

-- The office switches access on or off. Off is a block; on clears it.
create or replace function public.set_guardian_portal_access(p_student_id uuid, p_guardian_id uuid, p_allowed boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id uuid := app.auth_tenant_id();
  v_campus_id uuid;
begin
  if app.auth_role() not in ('admissions_officer', 'principal', 'vice_principal', 'owner', 'super_admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select campus_id into v_campus_id from public.student where id = p_student_id and tenant_id = v_tenant_id;
  if v_campus_id is null then
    raise exception 'STUDENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('owner', 'super_admin') and not (v_campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  update public.student_guardian
     set portal_access     = coalesce(p_allowed, false),
         portal_blocked_at = case when coalesce(p_allowed, false) then null else coalesce(portal_blocked_at, clock_timestamp()) end,
         portal_blocked_by = case when coalesce(p_allowed, false) then null else coalesce(portal_blocked_by, (select auth.uid())) end
   where student_id = p_student_id and guardian_id = p_guardian_id and to_date is null;
  if not found then
    raise exception 'LINK_NOT_FOUND' using errcode = 'P0002';
  end if;
end;
$$;

revoke execute on function public.set_guardian_portal_access(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_guardian_portal_access(uuid, uuid, boolean) to authenticated, service_role;

-- A signed-in parent links another child. A blocked link answers "blocked" and stays off.
create or replace function public.claim_additional_student(p_gr_no text, p_cnic_last6 text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid         uuid := (select auth.uid());
  v_device      text := 'uid:' || coalesce((select auth.uid())::text, '');
  v_gr          text := regexp_replace(coalesce(p_gr_no, ''), '\D', '', 'g');
  v_cnic6       text := right(regexp_replace(coalesce(p_cnic_last6, ''), '\D', '', 'g'), 6);
  v_guardian_id uuid;
  v_tenant_id   uuid;
  v_student_id  uuid;
  v_blocked     boolean;
begin
  if v_uid is null or app.auth_role() <> 'parent' then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select id, tenant_id into v_guardian_id, v_tenant_id from public.guardian where auth_user_id = v_uid;
  if v_guardian_id is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if app.fn_claim_device_locked(v_device) or app.fn_claim_gr_locked(v_tenant_id, v_gr) then
    insert into public.guardian_claim_attempt (tenant_id, gr_digits, device_hash, outcome)
    values (v_tenant_id, nullif(v_gr, ''), v_device, 'locked');
    return jsonb_build_object('status', 'locked');
  end if;

  select sg.student_id, sg.portal_blocked_at is not null into v_student_id, v_blocked
    from public.student_guardian sg
    join public.student s on s.id = sg.student_id
    join public.guardian g on g.id = sg.guardian_id
   where sg.guardian_id = v_guardian_id and sg.to_date is null
     and s.tenant_id = v_tenant_id and s.gr_digits = v_gr and s.deleted_at is null
     and g.cnic_digits is not null and right(g.cnic_digits, 6) = v_cnic6;

  if v_student_id is null or v_gr = '' then
    insert into public.guardian_claim_attempt (tenant_id, gr_digits, device_hash, outcome)
    values (v_tenant_id, nullif(v_gr, ''), v_device, 'failed');
    return jsonb_build_object('status', 'not_found');
  end if;

  insert into public.guardian_claim_attempt (tenant_id, gr_digits, device_hash, outcome)
  values (v_tenant_id, v_gr, v_device, 'matched');

  -- The office switched this parent off for this child. Only the office switches it back on.
  if v_blocked then
    return jsonb_build_object('status', 'blocked');
  end if;

  update public.student_guardian set portal_access = true
   where guardian_id = v_guardian_id and student_id = v_student_id and to_date is null;

  return jsonb_build_object('status', 'linked', 'student_id', v_student_id);
end;
$$;

revoke execute on function public.claim_additional_student(text, text) from public, anon;
grant execute on function public.claim_additional_student(text, text) to authenticated, service_role;

-- The signed-out front door. A parent blocked from the child he names gets "blocked", no code.
create or replace function public.start_guardian_claim(
  p_school_code text,
  p_gr_no       text,
  p_cnic_last6  text,
  p_device_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_device      text := nullif(btrim(p_device_hash), '');
  v_tenant_id   uuid;
  v_gr          text := regexp_replace(coalesce(p_gr_no, ''), '\D', '', 'g');
  v_cnic6       text := right(regexp_replace(coalesce(p_cnic_last6, ''), '\D', '', 'g'), 6);
  v_student_id  uuid;
  v_campus_id   uuid;
  v_guardian_id uuid;
  v_phone       text;
  v_active      boolean;
  v_blocked     boolean;
  v_invite_id   uuid;
  v_token       text;
  v_claim_id    uuid;
begin
  if v_device is null or length(v_device) < 16 then
    raise exception 'DEVICE_REQUIRED' using errcode = '22023';
  end if;

  select id into v_tenant_id from public.tenant where slug = lower(btrim(coalesce(p_school_code, '')));

  if app.fn_claim_device_locked(v_device)
     or (v_tenant_id is not null and app.fn_claim_gr_locked(v_tenant_id, v_gr)) then
    insert into public.guardian_claim_attempt (tenant_id, gr_digits, device_hash, outcome)
    values (v_tenant_id, nullif(v_gr, ''), v_device, 'locked');
    return jsonb_build_object('status', 'locked');
  end if;

  if v_tenant_id is not null and v_gr <> '' and length(v_cnic6) = 6 then
    select s.id, s.campus_id into v_student_id, v_campus_id
      from public.student s
     where s.tenant_id = v_tenant_id and s.gr_digits = v_gr and s.deleted_at is null and s.status = 'active';

    if v_student_id is not null then
      select g.id, g.phone_e164, (g.auth_user_id is not null), (sg.portal_blocked_at is not null)
        into v_guardian_id, v_phone, v_active, v_blocked
        from public.student_guardian sg
        join public.guardian g on g.id = sg.guardian_id
       where sg.student_id = v_student_id and sg.to_date is null
         and g.cnic_digits is not null and right(g.cnic_digits, 6) = v_cnic6
       order by sg.is_primary desc
       limit 1;
    end if;
  end if;

  if v_guardian_id is null then
    insert into public.guardian_claim_attempt (tenant_id, gr_digits, device_hash, outcome)
    values (v_tenant_id, nullif(v_gr, ''), v_device, 'failed');
    return jsonb_build_object('status', 'not_found');
  end if;

  insert into public.guardian_claim_attempt (tenant_id, gr_digits, device_hash, outcome)
  values (v_tenant_id, v_gr, v_device, 'matched');

  if v_active then
    return jsonb_build_object('status', 'already_active');
  end if;

  if v_blocked then
    return jsonb_build_object('status', 'blocked');
  end if;

  update public.guardian_claim
     set status = 'expired'
   where student_id = v_student_id and guardian_id = v_guardian_id
     and status in ('pending_otp', 'manual_review', 'approved');

  if v_phone is null then
    insert into public.guardian_claim (tenant_id, campus_id, student_id, guardian_id, status, device_hash, review_reason, expires_at)
    values (v_tenant_id, v_campus_id, v_student_id, v_guardian_id, 'manual_review', v_device, 'NO_PHONE', now() + interval '14 days')
    returning id into v_claim_id;
    return jsonb_build_object('status', 'manual_review', 'claim_id', v_claim_id);
  end if;

  select i.invite_id, i.token into v_invite_id, v_token
    from app.fn_issue_guardian_invite(v_guardian_id, v_tenant_id, 'claim', interval '5 minutes', null) i;

  insert into public.guardian_claim (tenant_id, campus_id, student_id, guardian_id, status, device_hash, invite_id, expires_at)
  values (v_tenant_id, v_campus_id, v_student_id, v_guardian_id, 'pending_otp', v_device, v_invite_id, now() + interval '5 minutes')
  returning id into v_claim_id;

  return jsonb_build_object(
    'status', 'otp',
    'claim_id', v_claim_id,
    'token', v_token,
    'phone_masked', app.fn_mask_phone(v_phone)
  );
end;
$$;

revoke execute on function public.start_guardian_claim(text, text, text, text) from public, anon, authenticated;
grant execute on function public.start_guardian_claim(text, text, text, text) to service_role;

-- A child's medical record: a parent reads it only for a child he sees in the portal.
create or replace function public.fn_get_student_medical(p_student_id uuid)
returns public.student_medical
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student    public.student%rowtype;
  v_result     public.student_medical%rowtype;
  v_authorized boolean := false;
begin
  select * into v_student from public.student where id = p_student_id;
  if not found or v_student.tenant_id <> app.auth_tenant_id() then
    raise exception 'STUDENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  if app.auth_role() in ('super_admin', 'owner', 'principal', 'nurse') then
    v_authorized := true;
  elsif app.auth_role() = 'class_teacher' then
    -- "current" class teacher only: the allocation range from FR-E08 must
    -- cover today, not just any allocation that ever existed.
    v_authorized := exists (
      select 1 from public.enrolment e
        join public.section_class_teacher sct on sct.section_id = e.section_id
       where e.student_id = p_student_id and e.status = 'active'
         and sct.staff_id = auth.uid() and sct.validity @> current_date
    );
  elsif app.auth_role() = 'parent' then
    -- The same list every portal page uses: linked, current, and not blocked.
    v_authorized := p_student_id = any (app.auth_guardian_student_ids());
  end if;

  if not v_authorized then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  insert into public.phi_access_log (student_id, accessed_by) values (p_student_id, auth.uid());

  select * into v_result from public.student_medical where student_id = p_student_id;
  return v_result;
end;
$$;

-- ── 2. the invite link alone gives away nothing and opens nothing (AUTH-01) ───────────────────

-- Whether this session was opened by typing a one-time code. The auth service writes how a
-- session signed in into its token ("amr"); a password or a link signed in elsewhere does not count.
create or replace function app.fn_session_signed_in_by_code()
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
      from jsonb_array_elements(
             case when jsonb_typeof(app.jwt() -> 'amr') = 'array' then app.jwt() -> 'amr' else '[]'::jsonb end
           ) as a
     where a ->> 'method' = 'otp' or a #>> '{}' = 'otp'
  );
$$;

revoke execute on function app.fn_session_signed_in_by_code() from public, anon;
grant execute on function app.fn_session_signed_in_by_code() to authenticated, service_role;

-- The preview a signed-out visitor sees: the school, the name, and the phone with its middle
-- hidden. The full number is no longer in it, for any kind of invite.
drop function if exists public.get_guardian_invite_preview(text);
create function public.get_guardian_invite_preview(p_token text)
returns table (tenant_name text, guardian_name text, valid boolean, locked boolean, is_claim boolean, phone_masked text, has_phone boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select t.name,
         g.name_en,
         (i.consumed_at is null and i.expires_at > now() and g.auth_user_id is null) as valid,
         public.is_guardian_otp_locked(g.id) as locked,
         (i.sent_channel = 'claim') as is_claim,
         app.fn_mask_phone(g.phone_e164) as phone_masked,
         (g.phone_e164 is not null) as has_phone
    from public.guardian_invite i
    join public.guardian g on g.id = i.guardian_id
    join public.tenant t on t.id = i.tenant_id
   where i.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
$$;

revoke execute on function public.get_guardian_invite_preview(text) from public;
grant execute on function public.get_guardian_invite_preview(text) to anon, authenticated, service_role;

-- The number the code goes to. For the server only: it sends and checks the code with it.
create or replace function public.guardian_invite_phone(p_token text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select g.phone_e164
    from public.guardian_invite i
    join public.guardian g on g.id = i.guardian_id
   where i.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
     and i.consumed_at is null
     and i.expires_at > now()
     and g.auth_user_id is null;
$$;

revoke execute on function public.guardian_invite_phone(text) from public, anon, authenticated;
grant execute on function public.guardian_invite_phone(text) to service_role;

-- Right and wrong codes are written down by the server only. Signed-out and signed-in callers
-- could write them before, which let a link holder lock a parent out or burn a claim.
revoke execute on function public.register_guardian_otp_attempt(text, text) from public, anon, authenticated;
grant execute on function public.register_guardian_otp_attempt(text, text) to service_role;

-- Activation. Three proofs, all needed:
--   the signed-in login carries the parent's number (as before);
--   this session was opened by typing a one-time code;
--   the server recorded a right code for this parent, after this invite was made and in the
--   last 15 minutes.
-- A login that carries the number but got its session another way (a password, a number set
-- without a code) is refused. A blocked child stays hidden.
create or replace function public.activate_guardian_account(p_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invite record;
  v_uid    uuid := (select auth.uid());
  v_phone  text;
  v_claim_student uuid;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED' using errcode = '28000';
  end if;

  select i.id, i.consumed_at, i.expires_at, i.created_at, i.guardian_id, i.sent_channel,
         g.phone_e164 as guardian_phone, g.auth_user_id as guardian_auth_user_id
    into v_invite
    from public.guardian_invite i
    join public.guardian g on g.id = i.guardian_id
   where i.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');

  if not found then
    raise exception 'INVITE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_invite.consumed_at is not null then
    raise exception 'INVITE_ALREADY_USED' using errcode = '55000';
  end if;
  if v_invite.expires_at <= now() then
    raise exception 'INVITE_EXPIRED' using errcode = '55000';
  end if;
  if v_invite.guardian_auth_user_id is not null then
    raise exception 'GUARDIAN_ALREADY_ACTIVE' using errcode = '55000';
  end if;

  select phone into v_phone from auth.users where id = v_uid;
  if v_phone is distinct from ltrim(v_invite.guardian_phone, '+') then
    raise exception 'INVITE_PHONE_MISMATCH' using errcode = '55000';
  end if;

  if not app.fn_session_signed_in_by_code()
     or not exists (
       select 1
         from public.guardian_otp_attempt a
        where a.guardian_id = v_invite.guardian_id
          and a.kind = 'verify_succeeded'
          and a.created_at >= v_invite.created_at
          and a.created_at >= clock_timestamp() - interval '15 minutes'
     ) then
    raise exception 'PHONE_NOT_VERIFIED' using errcode = '42501',
      detail = 'Activation needs the code that was sent to the phone on this invite.';
  end if;

  update public.guardian set auth_user_id = v_uid where id = v_invite.guardian_id;
  update public.guardian_invite set consumed_at = now() where id = v_invite.id;

  if v_invite.sent_channel = 'claim' then
    select student_id into v_claim_student from public.guardian_claim where invite_id = v_invite.id;
    if v_claim_student is not null then
      update public.student_guardian
         set portal_access = (student_id = v_claim_student and portal_blocked_at is null)
       where guardian_id = v_invite.guardian_id and to_date is null;
      update public.guardian_claim set status = 'activated', resolved_at = now() where invite_id = v_invite.id;
    end if;
  end if;

  return v_invite.guardian_id;
end;
$$;

revoke execute on function public.activate_guardian_account(text) from public, anon;
grant execute on function public.activate_guardian_account(text) to authenticated, service_role;

-- ── 3. who reads a guardian's record, and the CNIC on it (PORTAL-02) ──────────────────────────

-- The roles that handle identity papers: leadership and the front office (the admissions officer
-- and the receptionist). The accountant is not among them: no fee screen uses a parent's CNIC,
-- and the report builder already keeps that column from the accountant.
create or replace function app.fn_can_read_guardian_identity()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(
    (select app.auth_role()) in ('super_admin', 'owner', 'principal', 'vice_principal', 'admissions_officer', 'receptionist'),
    false
  );
$$;

revoke execute on function app.fn_can_read_guardian_identity() from public, anon;
grant execute on function app.fn_can_read_guardian_identity() to authenticated, service_role;

-- A parent reads his own record (guardian_parent_read_self, unchanged) and nobody else's. Staff
-- read the guardians of students in their campuses, except the two roles that have no work with
-- families: the librarian and the HR manager.
drop policy if exists guardian_read_if_linked_child_in_scope on public.guardian;
create policy guardian_read_if_linked_child_in_scope on public.guardian for select to authenticated
  using (
    tenant_id = (select app.auth_tenant_id())
    and (select app.auth_role()) not in ('parent', 'student', 'none', 'librarian', 'hr_manager')
    and (
      (select app.auth_role()) in ('super_admin', 'owner')
      or exists (
        select 1
          from public.student_guardian sg
          join public.student s on s.id = sg.student_id
         where sg.guardian_id = guardian.id
           and s.campus_id = any ((select app.auth_campus_ids())::uuid[])
      )
    )
  );

-- The CNIC columns leave the general read. Every other column stays readable, and the list is
-- built from the table as it stands, so a column added since is not left out.
-- NOTE for later migrations: a new column on guardian or family_group needs its own
--   grant select (new_column) on public.<table> to authenticated;
-- supabase/tests/database/audit_family_privacy.test.sql fails until it has one.
do $$
declare
  v_cols text;
begin
  select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into v_cols
    from pg_catalog.pg_attribute a
   where a.attrelid = 'public.guardian'::regclass and a.attnum > 0 and not a.attisdropped
     and a.attname not in ('cnic', 'cnic_digits');
  execute 'revoke all on public.guardian from anon';
  execute 'revoke select on public.guardian from authenticated';
  execute format('grant select (%s) on public.guardian to authenticated', v_cols);

  select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into v_cols
    from pg_catalog.pg_attribute a
   where a.attrelid = 'public.family_group'::regclass and a.attnum > 0 and not a.attisdropped
     and a.attname <> 'father_cnic';
  execute 'revoke all on public.family_group from anon';
  execute 'revoke select on public.family_group from authenticated';
  execute format('grant select (%s) on public.family_group to authenticated', v_cols);
end;
$$;

-- One guardian's CNIC, for the roles above and only inside their own school and campuses.
create or replace function app.fn_guardian_cnic(p_guardian_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select g.cnic
    from public.guardian g
   where g.id = p_guardian_id
     and g.tenant_id = app.auth_tenant_id()
     and app.fn_can_read_guardian_identity()
     and (
       app.auth_role() in ('super_admin', 'owner')
       or exists (
         select 1
           from public.student_guardian sg
           join public.student s on s.id = sg.student_id
          where sg.guardian_id = g.id and s.campus_id = any (app.auth_campus_ids())
       )
     );
$$;

revoke execute on function app.fn_guardian_cnic(uuid) from public, anon;
grant execute on function app.fn_guardian_cnic(uuid) to authenticated, service_role;

-- The father's CNIC of each family, for the family list.
create or replace function public.family_group_identity()
returns table (family_group_id uuid, father_cnic text)
language sql
stable
security definer
set search_path = ''
as $$
  select f.id, f.father_cnic
    from public.family_group f
   where f.tenant_id = app.auth_tenant_id()
     and app.fn_can_read_guardian_identity();
$$;

revoke execute on function public.family_group_identity() from public, anon;
grant execute on function public.family_group_identity() to authenticated, service_role;

-- Search by CNIC: the ids of the guardians with exactly this number, for the same roles.
create or replace function app.fn_guardian_ids_by_cnic(p_digits text)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(g.id), '{}'::uuid[])
    from public.guardian g
   where g.tenant_id = app.auth_tenant_id()
     and app.fn_can_read_guardian_identity()
     and length(coalesce(p_digits, '')) >= 10
     and g.cnic is not null
     and g.cnic_digits = p_digits;
$$;

revoke execute on function app.fn_guardian_ids_by_cnic(text) from public, anon;
grant execute on function app.fn_guardian_ids_by_cnic(text) to authenticated, service_role;

-- The student list's "Parent CNIC" search calls this: the same answer, from whatever was typed.
create or replace function public.guardian_ids_by_cnic(p_cnic text)
returns uuid[]
language sql
stable
set search_path = ''
as $$
  select app.fn_guardian_ids_by_cnic(regexp_replace(coalesce(p_cnic, ''), '\D', '', 'g'));
$$;

revoke execute on function public.guardian_ids_by_cnic(text) from public, anon;
grant execute on function public.guardian_ids_by_cnic(text) to authenticated, service_role;

-- The search box and the report builder's student data read guardian.cnic with the caller's own
-- rights, so both would now be refused outright. Each is changed where it stands: the search
-- matches a CNIC through the function above and no longer prints one under a name; the report
-- column goes through fn_guardian_cnic and is empty for everyone else.
do $$
declare
  v_def text;
  v_new text;
begin
  -- global_search
  select pg_catalog.pg_get_functiondef('public.global_search(text, integer)'::regprocedure) into v_def;
  v_new := v_def;
  if position('v_cnic_ids' in v_new) = 0 then
    if position(E'  v_is_id   boolean;\n' in v_new) = 0
       or position('coalesce(g.phone_e164, g.cnic, ''—'')' in v_new) = 0
       or position('case when g.cnic is not null and g.cnic_digits = v_digits then ''cnic'' else ''phone'' end' in v_new) = 0
       or position('(g.cnic is not null and g.cnic_digits = v_digits)' in v_new) = 0
       or position(E'  return query\n' in v_new) = 0 then
      raise exception 'global_search no longer has the text this migration changes; update the migration';
    end if;
    v_new := replace(v_new, E'  v_is_id   boolean;\n', E'  v_is_id   boolean;\n  v_cnic_ids uuid[] := ''{}''::uuid[];\n');
    v_new := replace(v_new, 'coalesce(g.phone_e164, g.cnic, ''—'')', 'coalesce(g.phone_e164, ''—'')');
    v_new := replace(v_new,
      'case when g.cnic is not null and g.cnic_digits = v_digits then ''cnic'' else ''phone'' end',
      'case when g.id = any (v_cnic_ids) then ''cnic'' else ''phone'' end');
    v_new := replace(v_new, '(g.cnic is not null and g.cnic_digits = v_digits)', 'g.id = any (v_cnic_ids)');
    -- the first "return query" is the one that opens the search itself
    v_new := overlay(v_new placing
      E'  -- A CNIC is matched by a function that answers only the roles that handle identity papers.\n  if length(v_digits) >= 10 then\n    v_cnic_ids := app.fn_guardian_ids_by_cnic(v_digits);\n  end if;\n\n  return query\n'
      from position(E'  return query\n' in v_new) for length(E'  return query\n'));
    if position('g.cnic' in v_new) > 0 then
      raise exception 'global_search still reads guardian.cnic after the change';
    end if;
    execute v_new;
  end if;

  -- v_ds_student_enrolment
  select pg_catalog.pg_get_viewdef('public.v_ds_student_enrolment'::regclass, true) into v_def;
  if position('fn_guardian_cnic' in v_def) = 0 then
    if position('gg.cnic,' in v_def) = 0 then
      raise exception 'v_ds_student_enrolment no longer has the text this migration changes; update the migration';
    end if;
    v_new := replace(v_def, 'gg.cnic,', 'app.fn_guardian_cnic(gg.id) AS cnic,');
    execute 'create or replace view public.v_ds_student_enrolment with (security_invoker = true) as ' || v_new;
  end if;
end;
$$;

-- ── 4. pay, bank and loan history is for the owner (HR-02) ────────────────────────────────────
create table if not exists public.audit_owner_only_table (
  table_name text primary key,
  why        text not null
);
comment on table public.audit_owner_only_table is
  'Tables whose audit-log rows only the owner (and Seena support) may read. A principal reads the rest of the audit log but cannot open these tables anywhere else, so their history is closed to them too.';

alter table public.audit_owner_only_table enable row level security;
revoke all on public.audit_owner_only_table from public, anon, authenticated;
grant select on public.audit_owner_only_table to authenticated;
grant all on public.audit_owner_only_table to service_role;

drop policy if exists audit_owner_only_table_read on public.audit_owner_only_table;
create policy audit_owner_only_table_read on public.audit_owner_only_table for select to authenticated
  using ((select app.auth_role()) not in ('parent', 'student', 'none'));
drop policy if exists portal_roles_blocked on public.audit_owner_only_table;
create policy portal_roles_blocked on public.audit_owner_only_table as restrictive for all to authenticated
  using ((select app.auth_role()) not in ('parent', 'student'))
  with check ((select app.auth_role()) not in ('parent', 'student'));

insert into public.audit_owner_only_table (table_name, why) values
  ('employee_salary_structure', 'salary'),
  ('employee_bank_detail',      'bank account'),
  ('staff_bank_account',        'bank account'),
  ('staff_loan',                'loan or advance'),
  ('staff_loan_recovery',       'loan or advance'),
  ('payroll_config',            'payroll'),
  ('payroll_run',               'payroll'),
  ('payroll_run_line',          'payroll'),
  ('payroll_adjustment',        'payroll'),
  ('payroll_arrear',            'payroll'),
  ('payslip',                   'payroll'),
  ('payslip_denied_access',     'payroll'),
  ('staff_settlement',          'final settlement'),
  ('staff_settlement_line',     'final settlement')
on conflict (table_name) do nothing;

create or replace function app.fn_audit_owner_only_tables()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(t.table_name), '{}'::text[]) from public.audit_owner_only_table t;
$$;

revoke execute on function app.fn_audit_owner_only_tables() from public, anon;
grant execute on function app.fn_audit_owner_only_tables() to authenticated, service_role;

-- On top of the existing rule (owner, principal and support read the log; a principal only his
-- campuses): the rows of the tables above are for the owner and support.
drop policy if exists audit_log_pay_tables_owner_only on public.audit_log;
create policy audit_log_pay_tables_owner_only on public.audit_log as restrictive for select to authenticated
  using (
    (select app.auth_role()) in ('super_admin', 'owner')
    or table_name <> all ((select app.fn_audit_owner_only_tables())::text[])
  );

notify pgrst, 'reload schema';
