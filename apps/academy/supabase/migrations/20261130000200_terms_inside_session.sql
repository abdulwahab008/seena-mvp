-- Terms were saved with any dates: ending after the session ended, or overlapping
-- each other, which breaks term-wise attendance and report cards. Each term must now
-- fall inside its session, end on or after it starts, and not overlap another term.

CREATE OR REPLACE FUNCTION public.set_academic_terms(p_session_id uuid, p_terms jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id uuid := app.auth_tenant_id();
  v_count     int;
  -- Deliberately unconstrained scale: a numeric(6,2) variable would render
  -- a whole-number sum as "95.00" via RAISE's %-formatting, breaking the
  -- exact TERM_WEIGHTAGE_SUM=95 message the acceptance criteria specify.
  v_sum       numeric;
  v_locked    int;
begin
  if v_tenant_id is null or app.auth_role() not in ('owner', 'principal', 'exam_controller', 'super_admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if not exists (select 1 from public.academic_session where id = p_session_id and tenant_id = v_tenant_id) then
    raise exception 'SESSION_NOT_FOUND' using errcode = 'P0002';
  end if;

  select count(*) into v_locked from public.academic_term where session_id = p_session_id and is_locked;
  if v_locked > 0 then
    raise exception 'TERM_LOCKED' using errcode = '55000';
  end if;

  select count(*), coalesce(sum((t->>'weightage')::numeric), 0)
    into v_count, v_sum
    from jsonb_array_elements(p_terms) as t;

  if v_count < 1 or v_count > 4 then
    raise exception 'TERM_COUNT_INVALID: % (must be 1-4)', v_count using errcode = '22023';
  end if;
  if v_sum <> 100 then
    raise exception 'TERM_WEIGHTAGE_SUM=%', v_sum using errcode = '22023';
  end if;

  if exists (
    select 1
      from jsonb_array_elements(p_terms) as t
      join public.academic_session s on s.id = p_session_id
     where (t->>'starts_on')::date > (t->>'ends_on')::date
        or (t->>'starts_on')::date < s.starts_on
        or (t->>'ends_on')::date > s.ends_on
  ) then
    raise exception 'TERM_OUTSIDE_SESSION' using errcode = '22023';
  end if;
  if exists (
    select 1
      from jsonb_array_elements(p_terms) with ordinality as a(t, i)
      join jsonb_array_elements(p_terms) with ordinality as b(t, i) on b.i > a.i
     where daterange((a.t->>'starts_on')::date, (a.t->>'ends_on')::date, '[]')
        && daterange((b.t->>'starts_on')::date, (b.t->>'ends_on')::date, '[]')
  ) then
    raise exception 'TERM_OVERLAP' using errcode = '22023';
  end if;

  delete from public.academic_term where session_id = p_session_id;

  insert into public.academic_term (tenant_id, session_id, name, name_ur, starts_on, ends_on, weightage, sequence)
  select v_tenant_id,
         p_session_id,
         t->>'name',
         t->>'name_ur',
         (t->>'starts_on')::date,
         (t->>'ends_on')::date,
         (t->>'weightage')::numeric,
         (row_number() over ())::smallint
    from jsonb_array_elements(p_terms) as t;
end;
$function$;
