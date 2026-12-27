-- Smoke-test fixes (2026-12-01):
-- a re-check can't raise marks above the paper's maximum; a back-dated board fee version ends where the next one starts,
-- so exactly one version applies to any date; the same invigilation exclusion can't be added twice.

CREATE OR REPLACE FUNCTION public.decide_result_recheck(p_id uuid, p_changed boolean, p_marks_after numeric DEFAULT NULL::numeric, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v public.result_recheck%rowtype;
begin
  select * into v from public.result_recheck where id = p_id and tenant_id = app.auth_tenant_id() for update;
  if not found then
    raise exception 'RECHECK_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform app.fn_assert_exam_admin(v.campus_id);
  if v.status <> 'requested' then
    raise exception 'RECHECK_DECIDED' using errcode = '55000';
  end if;
  if p_changed and p_marks_after is null then
    raise exception 'MARKS_REQUIRED' using errcode = '22023';
  end if;
  if p_changed and (p_marks_after < 0 or p_marks_after > coalesce((
        select sr.max_marks from public.subject_result sr
         where sr.exam_term_id = v.exam_term_id and sr.enrolment_id = v.enrolment_id and sr.subject_id = v.subject_id), p_marks_after)) then
    raise exception 'MARKS_OUT_OF_RANGE' using errcode = '22023';
  end if;
  update public.result_recheck
     set status = case when p_changed then 'changed' else 'unchanged' end,
         marks_after = case when p_changed then p_marks_after else marks_before end,
         outcome_note = nullif(btrim(coalesce(p_note, '')), ''),
         decided_by = auth.uid(), decided_at = now()
   where id = p_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_board_fee_schedule(p_board_code text, p_session_year integer, p_candidate_category text, p_per_candidate bigint, p_per_paper bigint, p_effective_from date, p_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid := app.auth_tenant_id();
  v_id     uuid;
begin
  if v_tenant is null or app.auth_role() not in ('super_admin', 'owner', 'principal', 'exam_controller', 'accountant') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_candidate_category not in ('regular', 'improvement', 'private') or p_per_candidate < 0 or p_per_paper < 0
     or (p_per_candidate = 0 and p_per_paper = 0) or p_effective_from is null then
    raise exception 'SCHEDULE_INVALID' using errcode = '22023';
  end if;

  -- A revision closes the version it replaces the day before it takes effect, so
  -- exactly one version applies to any date.
  update public.board_fee_schedule s
     set effective_to = p_effective_from - 1
   where s.tenant_id = v_tenant and s.board_code = p_board_code and s.session_year = p_session_year
     and s.candidate_category = p_candidate_category and s.effective_from < p_effective_from
     and (s.effective_to is null or s.effective_to >= p_effective_from);

  -- A back-dated version runs until the next later version starts.
  insert into public.board_fee_schedule (tenant_id, board_code, session_year, candidate_category, per_candidate_amount,
                                         per_paper_amount, effective_from, effective_to, note, created_by)
  values (v_tenant, p_board_code, p_session_year, p_candidate_category, p_per_candidate, p_per_paper, p_effective_from,
          (select min(s.effective_from) - 1 from public.board_fee_schedule s
            where s.tenant_id = v_tenant and s.board_code = p_board_code and s.session_year = p_session_year
              and s.candidate_category = p_candidate_category and s.effective_from > p_effective_from),
          nullif(btrim(p_note), ''), (select auth.uid()))
  returning id into v_id;
  return v_id;
exception when unique_violation then
  raise exception 'SCHEDULE_EXISTS' using errcode = '23505';
end;
$function$;

CREATE OR REPLACE FUNCTION public.add_invigilation_exclusion(p_exam_term_id uuid, p_staff_user_id uuid, p_date date, p_reason text, p_slot_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_term public.exam_term%rowtype;
  v_id   uuid;
begin
  select * into v_term from public.exam_term where id = p_exam_term_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'EXAM_TERM_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform app.fn_exam_office(v_term.campus_id);
  if not exists (select 1 from public.staff where user_id = p_staff_user_id and tenant_id = v_term.tenant_id) then
    raise exception 'STAFF_NOT_IN_POOL' using errcode = 'P0002';
  end if;
  if (p_date is null) = (p_slot_id is null) then
    raise exception 'EXCLUSION_TARGET_INVALID' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_reason, ''))) = 0 then
    raise exception 'REASON_REQUIRED' using errcode = '22023';
  end if;
  if exists (select 1 from public.invigilation_constraint
              where exam_term_id = p_exam_term_id and staff_id = p_staff_user_id
                and exclude_date is not distinct from p_date and slot_id is not distinct from p_slot_id) then
    raise exception 'EXCLUSION_EXISTS' using errcode = '23505';
  end if;
  insert into public.invigilation_constraint (tenant_id, campus_id, exam_term_id, staff_id, exclude_date, slot_id, reason, created_by)
  values (v_term.tenant_id, v_term.campus_id, p_exam_term_id, p_staff_user_id, p_date, p_slot_id, btrim(p_reason), (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$function$;
