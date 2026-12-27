-- Audit step 3.34 (AUTH-13, PORTAL-08): a GR number signs in to the school it belongs to, and a
-- parent abroad can ask for a sign-in code.
--
-- AUTH-13. resolve_student_login() looked a GR number up across every school and took the newest
-- match. Two schools both have a "GR-1001"; a student of the older school was sent to the other
-- school's account, could never sign in, and each try counted against that other child's
-- lock-out. It also matched on digits alone for any text, so a staff username such as "ali2"
-- could land on the student whose GR number is "2".
--
-- resolve_student_login_at() answers only when exactly one student matches: inside the named
-- school when a school code is given, otherwise across the schools being served. A match on
-- digits alone is tried only when what was typed is digits alone.
--
-- PORTAL-08. issue_otp() refused every number outside Pakistan, so a parent working abroad could
-- not ask for a sign-in code at all. It now also takes a number written in international form
-- (+971 50 1234567, 0044 7700 900123). Pakistani numbers are read exactly as before.

create function public.resolve_student_login_at(p_identifier text, p_school_code text default null)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id     text := btrim(coalesce(p_identifier, ''));
  v_school text := nullif(lower(btrim(coalesce(p_school_code, ''))), '');
  v_email  text;
  v_n      int;
begin
  if v_id = '' or length(v_id) > 64 then
    return null;
  end if;

  select count(distinct s.id), min(u.email::text) into v_n, v_email
    from public.student_portal_account spa
    join public.student s on s.id = spa.student_id and s.deleted_at is null
    join public.tenant t on t.id = s.tenant_id and t.status = 'active' and t.deleted_at is null
    join auth.users u on u.id = spa.user_id
   where upper(s.gr_number) = upper(v_id)
     and (v_school is null or t.slug = v_school);
  if v_n = 1 then
    return v_email;
  end if;
  if v_n > 1 or v_id !~ '^[0-9]+$' then
    return null;
  end if;

  -- "1001" typed for "GR-1001".
  select count(distinct s.id), min(u.email::text) into v_n, v_email
    from public.student_portal_account spa
    join public.student s on s.id = spa.student_id and s.deleted_at is null
    join public.tenant t on t.id = s.tenant_id and t.status = 'active' and t.deleted_at is null
    join auth.users u on u.id = spa.user_id
   where s.gr_digits = v_id
     and (v_school is null or t.slug = v_school);
  if v_n = 1 then
    return v_email;
  end if;
  return null;
end;
$$;

revoke execute on function public.resolve_student_login_at(text, text) from public, anon, authenticated;
grant execute on function public.resolve_student_login_at(text, text) to service_role;

comment on function public.resolve_student_login_at(text, text) is
  'The sign-in address of the one student a GR number names: in the school with this code, or, with no code, across the schools being served. Null when nobody or more than one student matches. Server only.';

-- ── phone numbers from abroad ────────────────────────────────────────────────

create function public.normalize_phone_e164(p_phone text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_pk text := public.normalize_pk_phone(p_phone);
  v    text := regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g');
begin
  if v_pk is not null then
    return v_pk;
  end if;
  if v ~ '^00[1-9]' then
    v := '+' || substring(v from 3);
  end if;
  -- A number that starts +92 is Pakistani: if the rule above did not accept it, it is wrong.
  if v ~ '^\+[1-9][0-9]{7,14}$' and v !~ '^\+92' then
    return v;
  end if;
  return null;
end;
$$;

revoke execute on function public.normalize_phone_e164(text) from public, anon;
grant execute on function public.normalize_phone_e164(text) to authenticated, service_role;

comment on function public.normalize_phone_e164(text) is
  'A Pakistani number in +92 form (as normalize_pk_phone), or a number from abroad written with + or 00 and its country code. Null for anything else.';

create or replace function public.issue_otp(p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text;
  v_count int;
begin
  v_phone := public.normalize_phone_e164(p_phone);
  if v_phone is null then
    raise exception 'PHONE_INVALID' using errcode = '22023';
  end if;

  select count(*) into v_count
    from public.otp_attempt
   where phone_e164 = v_phone
     and kind = 'issued'
     and created_at > now() - interval '1 hour';

  if v_count >= 6 then
    raise exception 'OTP_RATE_LIMITED' using errcode = '42901', detail = 'retry_after_seconds=3600';
  end if;

  insert into public.otp_attempt (phone_e164, kind) values (v_phone, 'issued');

  return jsonb_build_object('phone_e164', v_phone);
end;
$$;

revoke execute on function public.issue_otp(text) from public;
grant execute on function public.issue_otp(text) to anon, authenticated, service_role;

-- The two functions that count wrong codes read the number the same way, or a number from abroad
-- would never be locked and its attempts could not be recorded.
create or replace function public.is_otp_locked(p_phone text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with v as (select public.normalize_phone_e164(p_phone) as phone),
  last_issued as (
    select seq from public.otp_attempt, v
     where phone_e164 = v.phone and kind = 'issued'
     order by seq desc limit 1
  )
  select count(*) >= 5
    from public.otp_attempt, v
   where phone_e164 = v.phone
     and kind = 'verify_failed'
     and seq > coalesce((select seq from last_issued), -1);
$$;

revoke execute on function public.is_otp_locked(text) from public;
grant execute on function public.is_otp_locked(text) to anon, authenticated, service_role;

create or replace function public.register_otp_attempt(p_phone text, p_kind text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.otp_attempt (phone_e164, kind)
  select public.normalize_phone_e164(p_phone), p_kind
   where public.normalize_phone_e164(p_phone) is not null;
$$;

revoke execute on function public.register_otp_attempt(text, text) from public, anon, authenticated;
grant execute on function public.register_otp_attempt(text, text) to service_role;
