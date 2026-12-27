-- A school moving in brings what each student owes today. Each balance becomes one unpaid "Previous dues"
-- challan, billed for the month before the switch-over and posted to the ledger like a generated challan,
-- so the next challan shows it as arrears and a payment settles it oldest-first, as any other dues.
--
-- import_opening_balances(..., p_commit => false) only checks the rows; with true it writes them.
-- Each row is { row, gr_number, amount_paisa }.
create or replace function public.import_opening_balances(
  p_campus_id uuid, p_session_id uuid, p_as_of date, p_rows jsonb, p_commit boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id  uuid := app.auth_tenant_id();
  v_period     date := (date_trunc('month', p_as_of) - interval '1 month')::date;
  v_head_id    uuid;
  v_row        jsonb;
  v_amount     bigint;
  v_enrolment  record;
  v_challan_id uuid;
  v_ready      int := 0;
  v_total      bigint := 0;
  v_failed     jsonb := '[]'::jsonb;
  v_problem    text;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'accountant') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (p_campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not exists (select 1 from public.campus where id = p_campus_id and tenant_id = v_tenant_id) then
    raise exception 'CAMPUS_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_as_of is null then
    raise exception 'AS_OF_REQUIRED' using errcode = '22023';
  end if;

  if p_commit then
    select id into v_head_id from public.fee_head where tenant_id = v_tenant_id and code = 'PREV_DUES';
    if v_head_id is null then
      insert into public.fee_head (tenant_id, code, name_en, name_ur, is_refundable, carry_forward_on_arrears, default_frequency, is_mandatory, created_by)
      values (v_tenant_id, 'PREV_DUES', 'Previous dues', 'سابقہ واجبات', false, true, 'one_time', false, auth.uid())
      returning id into v_head_id;
    end if;
  end if;

  for v_row in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    v_problem := null;
    v_amount := nullif(v_row ->> 'amount_paisa', '')::bigint;
    select e.id as enrolment_id, s.id as student_id into v_enrolment
      from public.student s
      join public.enrolment e on e.student_id = s.id and e.session_id = p_session_id and e.campus_id = p_campus_id
                              and e.status = 'active' and e.deleted_at is null
     where s.tenant_id = v_tenant_id and s.deleted_at is null and s.gr_number = trim(v_row ->> 'gr_number')
     limit 1;

    if v_amount is null or v_amount <= 0 then
      v_problem := 'AMOUNT_INVALID';
    elsif v_enrolment.enrolment_id is null then
      v_problem := 'STUDENT_NOT_FOUND';
    elsif exists (select 1 from public.fee_challan c join public.fee_challan_line l on l.challan_id = c.id
                   join public.fee_head h on h.id = l.fee_head_id
                  where c.enrolment_id = v_enrolment.enrolment_id and c.status <> 'cancelled' and c.deleted_at is null and h.code = 'PREV_DUES') then
      v_problem := 'ALREADY_HAS_OPENING_BALANCE';
    elsif exists (select 1 from public.fee_challan where enrolment_id = v_enrolment.enrolment_id and session_id = p_session_id
                     and billing_period = v_period and status <> 'cancelled') then
      v_problem := 'PERIOD_ALREADY_BILLED';
    end if;

    if v_problem is not null then
      v_failed := v_failed || jsonb_build_array(jsonb_build_object('row', v_row -> 'row', 'gr_number', v_row ->> 'gr_number', 'code', v_problem));
      continue;
    end if;

    v_ready := v_ready + 1;
    v_total := v_total + v_amount;
    if not p_commit then
      continue;
    end if;

    insert into public.fee_challan (
      tenant_id, campus_id, enrolment_id, session_id, billing_period, challan_no, issue_date, due_date,
      gross_paisa, concession_paisa, arrears_paisa, arrears_source, net_paisa, note
    ) values (
      v_tenant_id, p_campus_id, v_enrolment.enrolment_id, p_session_id, v_period,
      public.next_challan_no(v_tenant_id, p_campus_id, p_session_id), current_date, p_as_of,
      v_amount, 0, 0, '[]'::jsonb, v_amount, 'Previous dues brought over from the old system'
    )
    returning id into v_challan_id;
    insert into public.fee_challan_line (challan_id, fee_head_id, amount_paisa, concession_paisa, net_paisa, line_type)
    values (v_challan_id, v_head_id, v_amount, 0, v_amount, 'charge');
    perform public.post_ledger_entry(v_enrolment.enrolment_id, 'charge', v_amount, 'debit', v_head_id, v_period, 'fee_challan', v_challan_id);
  end loop;

  return jsonb_build_object('ready', v_ready, 'total_paisa', v_total, 'failed', v_failed, 'billing_period', v_period);
end;
$$;
revoke execute on function public.import_opening_balances(uuid, uuid, date, jsonb, boolean) from public, anon;
grant execute on function public.import_opening_balances(uuid, uuid, date, jsonb, boolean) to authenticated;
