-- Audit step 3.34 (PORTAL-08): the limits on "claim your child" hold when the browser's cookie is
-- thrown away, and a stranger cannot keep a family out.
--
-- What was wrong.
--   1. The per-device limit (3 wrong tries in 10 minutes) was keyed on a cookie plus the network
--      address. Clear the cookie and the count starts again, so one person had as many tries as
--      they liked, bounded only by the per-child limit, across every child in the school.
--   2. The per-child limit (10 wrong tries in an hour locks that GR number for everyone) is what
--      stops guessing, but it also let anyone who knows a school code and a GR number keep that
--      family locked out for ever with ten wrong tries an hour. It even locked a parent who was
--      already signed in and adding a sibling, and that parent's own typing mistakes counted
--      towards locking the public form for the same child.
--
-- What changes.
--   - Every attempt also records a key of the network address alone. 20 wrong tries in an hour
--     from one network locks that network, cookie or no cookie.
--   - The per-child lock counts only tries made from the public form. A signed-in parent adding a
--     sibling is held by their own limit only, and their mistakes no longer lock the public form.
--   - The office sees which children's sign-up is paused right now (guardian_claim_paused), so it
--     can send that family an invitation link, which does not go through the public form.

set lock_timeout = '5s';

alter table public.guardian_claim_attempt add column if not exists network_hash text;

comment on column public.guardian_claim_attempt.network_hash is
  'A one-way key of the network address the attempt came from, without the browser cookie. Empty for attempts made by a signed-in parent and for attempts before January 2027.';

create function app.fn_claim_network_locked(p_network_hash text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_network_hash is not null and count(*) >= 20
    from public.guardian_claim_attempt
   where network_hash = p_network_hash and outcome = 'failed'
     and created_at > clock_timestamp() - interval '1 hour';
$$;

revoke execute on function app.fn_claim_network_locked(text) from public, anon, authenticated;

comment on function app.fn_claim_network_locked(text) is
  'True when 20 wrong claim attempts came from this network in the last hour.';

-- Tries by a signed-in parent (device key "uid:<login id>") are not counted against the child.
create or replace function app.fn_claim_gr_locked(p_tenant_id uuid, p_gr_digits text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select count(*) >= 10
    from public.guardian_claim_attempt
   where tenant_id = p_tenant_id and gr_digits = p_gr_digits and outcome = 'failed'
     and device_hash not like 'uid:%'
     and created_at > clock_timestamp() - interval '1 hour';
$$;

revoke execute on function app.fn_claim_gr_locked(uuid, text) from public, anon, authenticated;

-- ── the public form ──────────────────────────────────────────────────────────

drop function public.start_guardian_claim(text, text, text, text);

create function public.start_guardian_claim(
  p_school_code text,
  p_gr_no       text,
  p_cnic_last6  text,
  p_device_hash text,
  p_network_hash text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_device      text := nullif(btrim(p_device_hash), '');
  v_network     text := nullif(btrim(p_network_hash), '');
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
     or app.fn_claim_network_locked(v_network)
     or (v_tenant_id is not null and app.fn_claim_gr_locked(v_tenant_id, v_gr)) then
    insert into public.guardian_claim_attempt (tenant_id, gr_digits, device_hash, network_hash, outcome)
    values (v_tenant_id, nullif(v_gr, ''), v_device, v_network, 'locked');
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
    insert into public.guardian_claim_attempt (tenant_id, gr_digits, device_hash, network_hash, outcome)
    values (v_tenant_id, nullif(v_gr, ''), v_device, v_network, 'failed');
    return jsonb_build_object('status', 'not_found');
  end if;

  insert into public.guardian_claim_attempt (tenant_id, gr_digits, device_hash, network_hash, outcome)
  values (v_tenant_id, v_gr, v_device, v_network, 'matched');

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

revoke execute on function public.start_guardian_claim(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.start_guardian_claim(text, text, text, text, text) to service_role;

-- ── a signed-in parent adding a sibling ──────────────────────────────────────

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

  -- Only this parent's own wrong tries count here. They signed in with a code sent to their phone, and
  -- the match below is against their own children, so strangers' failures on the GR do not apply.
  if app.fn_claim_device_locked(v_device) then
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

-- ── what the office sees ─────────────────────────────────────────────────────

create function public.guardian_claim_paused()
returns table (gr_digits text, student_id uuid, student_name text, gr_number text, failed_attempts int, last_attempt_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select a.gr_digits, s.id, s.name_en, s.gr_number, count(*)::int, max(a.created_at)
    from public.guardian_claim_attempt a
    left join public.student s
      on s.tenant_id = a.tenant_id and s.gr_digits = a.gr_digits and s.deleted_at is null and s.status = 'active'
     and (app.auth_role() in ('owner', 'super_admin') or s.campus_id = any (app.auth_campus_ids()))
   where a.tenant_id = app.auth_tenant_id()
     and app.auth_role() in ('admissions_officer', 'principal', 'vice_principal', 'owner', 'super_admin')
     and a.outcome = 'failed'
     and a.device_hash not like 'uid:%'
     and a.gr_digits is not null
     and a.created_at > clock_timestamp() - interval '1 hour'
   group by a.gr_digits, s.id, s.name_en, s.gr_number
  having count(*) >= 10
   order by max(a.created_at) desc;
$$;

revoke execute on function public.guardian_claim_paused() from public, anon;
grant execute on function public.guardian_claim_paused() to authenticated, service_role;

comment on function public.guardian_claim_paused() is
  'For the office: the GR numbers whose "claim your child" sign-up is paused right now after ten wrong tries in an hour, with the child where the caller may see them.';
