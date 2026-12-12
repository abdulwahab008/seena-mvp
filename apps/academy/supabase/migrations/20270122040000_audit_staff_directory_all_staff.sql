-- ============================================================================
-- The staff directory lists every member of staff (audit UX-07).
--
-- Found while adding column sorting to the All Staff page. search_staff()
-- ended in "limit 50" whatever was asked, and the page calls it with no search
-- to list everyone. A school with more than 50 staff saw the first 50 names
-- in alphabetical order and nothing to say that the rest were left out; the
-- others could only be found by typing their name.
--
-- Now the limit applies only to a search, where it keeps the 50 closest
-- matches in order of likeness. With nothing typed, every member of staff the
-- caller may see is returned, in name order. Who may see whom, and who sees
-- the mobile number and identity document, is unchanged.
-- ============================================================================

set lock_timeout = '5s';

create or replace function public.search_staff(p_q text default null, p_include_former boolean default false)
returns table (
  staff_id                  uuid,
  employee_code             text,
  full_name                 text,
  full_name_ur              text,
  designation               text,
  department                text,
  gender                    public.gender,
  employment_status         public.employment_status,
  is_former                 boolean,
  mobile                    text,
  identity_document_number  text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_privileged boolean;
  v_q          text := nullif(trim(p_q), '');
begin
  if app.auth_role() = 'none' then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  v_privileged := app.auth_role() in ('super_admin', 'owner', 'principal', 'hr_manager');

  return query
  select
    s.id,
    s.employee_code,
    s.full_name,
    s.full_name_ur,
    d.name_en,
    dep.name_en,
    s.gender,
    s.employment_status,
    (s.employment_status = 'exited'),
    case when v_privileged then pc.mobile else null end,
    case when v_privileged then coalesce(s.cnic, s.passport_no) else null end
  from public.staff s
  left join public.designation d on d.id = s.designation_id
  left join public.department dep on dep.id = s.department_id
  left join public.staff_private_contact pc on pc.staff_id = s.id
  where s.tenant_id = app.auth_tenant_id()
    and (app.auth_role() in ('super_admin', 'owner') or s.campus_id = any(app.auth_campus_ids()))
    and (p_include_former or s.employment_status <> 'exited')
    and (
      v_q is null
      or s.employee_code = v_q
      or public.word_similarity(v_q, s.full_name) > 0.4
      or public.word_similarity(v_q, coalesce(s.full_name_ur, '')) > 0.4
    )
  order by greatest(public.word_similarity(coalesce(v_q, ''), s.full_name), public.word_similarity(coalesce(v_q, ''), coalesce(s.full_name_ur, ''))) desc, s.full_name
  -- The 50 best matches for a search; every member of staff when nothing is typed.
  limit case when v_q is null then null else 50 end;
end;
$$;

revoke execute on function public.search_staff(text, boolean) from public, anon;
grant execute on function public.search_staff(text, boolean) to authenticated;
