-- Smoke-test fixes (2026-12-01):
-- regenerating a payroll run clears its approval, so changed figures can't be locked unapproved;
-- an opening can't hire more people than its posts; appraisal cycle names are unique per session.

CREATE OR REPLACE FUNCTION public.generate_payroll_run(p_campus_id uuid, p_period_date date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id       uuid;
  v_period_month    date;
  v_period_end      date;
  v_run_id          uuid;
  v_run_status      public.payroll_run_status;
  v_cfg             record;
  v_payable_basis   numeric := 26;
  v_staff           record;
  v_structure       public.employee_salary_structure;
  v_unpaid_days     numeric := 0;
  v_basic           bigint := 0;
  v_gross           bigint := 0;
  v_att_ded         bigint := 0;
  v_taxable         bigint := 0;
  v_tax             bigint := 0;
  v_loan_rec        bigint := 0;
  v_other_ded       bigint := 0;
  v_net             bigint := 0;
  v_min_net         bigint := 0;
  v_line_id         uuid;
  v_comp            record;
  v_tot_gross       bigint := 0;
  v_tot_ded         bigint := 0;
  v_tot_net         bigint := 0;
  v_count           int := 0;
begin
  select tenant_id into v_tenant_id from public.campus where id = p_campus_id;
  if v_tenant_id is null then
    raise exception 'CAMPUS_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform app.fn_assert_payroll_access(array['super_admin', 'owner', 'hr_manager', 'accountant'], v_tenant_id, p_campus_id);

  -- Normalize to first day and last day of month
  v_period_month := date_trunc('month', p_period_date)::date;
  v_period_end   := (date_trunc('month', p_period_date) + interval '1 month - 1 day')::date;

  -- Acquire transaction-level lock to prevent concurrent generation races
  perform pg_advisory_xact_lock(hashtext('generate_payroll_run:' || p_campus_id::text || ':' || v_period_month::text));

  -- Check if a run already exists
  select id, status into v_run_id, v_run_status
  from public.payroll_run
  where campus_id = p_campus_id and period_month = v_period_month;

  if v_run_id is not null then
    if v_run_status in ('locked', 'paid') then
      raise exception 'PAYROLL_RUN_ALREADY_LOCKED' using errcode = 'P0001';
    end if;

    -- Recalculated figures need a fresh approval.
    update public.payroll_run set status = 'draft', approved_by = null, approved_at = null where id = v_run_id;

    -- Clean up previous draft line items & recoveries
    delete from public.staff_loan_recovery where payroll_run_id = v_run_id;
    delete from public.payroll_run_line where payroll_run_id = v_run_id;
  else
    insert into public.payroll_run (
      tenant_id, campus_id, period_month, status, generated_by
    ) values (
      v_tenant_id, p_campus_id, v_period_month, 'draft', auth.uid()
    )
    returning id into v_run_id;
  end if;

  -- Read campus payroll configuration
  select payable_day_basis, net_pay_floor_pct
  into v_cfg
  from public.payroll_config
  where campus_id = p_campus_id;

  if v_cfg.payable_day_basis = 'calendar' then
    v_payable_basis := extract(day from v_period_end);
  elsif v_cfg.payable_day_basis = 'working' then
    v_payable_basis := 22;
  else
    v_payable_basis := 26;
  end if;

  -- Ensure default salary components exist
  perform public.seed_default_salary_components(v_tenant_id);

  -- Iterate through active staff in this campus
  for v_staff in
    select s.id, s.employee_code, s.full_name
    from public.staff s
    where s.campus_id = p_campus_id
      and s.employment_status = 'active'
    order by s.employee_code
  loop
    v_basic     := 0;
    v_gross     := 0;
    v_taxable   := 0;
    v_other_ded := 0;

    -- Unpaid absence days
    v_unpaid_days := public.fn_unpaid_days(v_staff.id, v_period_month, v_period_end);

    -- Active salary structure
    select * into v_structure
    from public.fn_active_salary_structure(v_staff.id, v_period_end);

    -- Audit: someone with no salary structure was paid the flat allowances (Rs 5,000 conveyance)
    -- and charged EOBI on a basic of zero. Nobody is paid until HR sets their structure.
    if v_structure.id is null then
      continue;
    end if;
    v_basic := v_structure.basic_paisa;

    -- Attendance deduction on basic
    v_att_ded := public.fn_attendance_deduction_paisa(
      v_staff.id, v_basic, v_period_month, v_period_end, v_payable_basis
    );

    -- Calculate all components
    for v_comp in
      select * from public.fn_salary_for_period(
        v_staff.id, v_period_month, v_period_end, v_payable_basis, v_unpaid_days
      )
    loop
      if v_comp.component_type = 'earning' then
        v_gross := v_gross + v_comp.amount_paisa;
        if v_comp.is_taxable then
          v_taxable := v_taxable + v_comp.taxable_paisa;
        end if;
      elsif v_comp.component_type = 'deduction' then
        v_other_ded := v_other_ded + v_comp.amount_paisa;
      end if;
    end loop;

    -- Monthly withholding tax on taxable income
    v_tax := public.fn_monthly_withholding_paisa(v_staff.id, v_taxable);

    -- Accrue loan recovery
    v_loan_rec := public.fn_accrue_loan_recovery(v_run_id, v_staff.id, v_period_month);

    -- Net pay calculation
    v_net := v_gross - (v_att_ded + v_tax + v_loan_rec + v_other_ded);

    -- Apply floor if configured
    if coalesce(v_cfg.net_pay_floor_pct, 0) > 0 and v_gross > 0 then
      v_min_net := round((v_gross::numeric * v_cfg.net_pay_floor_pct) / 100.0)::bigint;
      v_net := greatest(v_net, v_min_net);
    else
      v_net := greatest(0, v_net);
    end if;

    -- Insert payroll run line
    insert into public.payroll_run_line (
      payroll_run_id,
      staff_id,
      basic_paisa,
      gross_paisa,
      attendance_deduction_paisa,
      tax_withholding_paisa,
      loan_recovery_paisa,
      other_deductions_paisa,
      net_paisa,
      unpaid_days,
      payable_days,
      status
    ) values (
      v_run_id,
      v_staff.id,
      v_basic,
      v_gross,
      v_att_ded,
      v_tax,
      v_loan_rec,
      v_other_ded,
      v_net,
      v_unpaid_days,
      v_payable_basis,
      'calculated'
    )
    returning id into v_line_id;

    -- Insert line component breakdown
    for v_comp in
      select * from public.fn_salary_for_period(
        v_staff.id, v_period_month, v_period_end, v_payable_basis, v_unpaid_days
      )
    loop
      insert into public.payroll_run_line_component (
        line_id, component_id, code, name_en, component_type, amount_paisa, is_taxable
      ) values (
        v_line_id, v_comp.component_id, v_comp.code, v_comp.name_en, v_comp.component_type::text, v_comp.amount_paisa, v_comp.is_taxable
      );
    end loop;

    -- Accumulate run totals
    v_tot_gross := v_tot_gross + v_gross;
    v_tot_ded   := v_tot_ded + (v_att_ded + v_tax + v_loan_rec + v_other_ded);
    v_tot_net   := v_tot_net + v_net;
    v_count     := v_count + 1;
  end loop;

  -- Update run summary totals
  update public.payroll_run
  set
    total_gross_paisa      = v_tot_gross,
    total_deductions_paisa = v_tot_ded,
    total_net_paisa        = v_tot_net,
    employee_count         = v_count,
    generated_at           = now()
  where id = v_run_id;

  return v_run_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.hire_applicant(p_application_id uuid, p_employee_code text, p_gender gender, p_cnic text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  a public.job_application%rowtype;
  j public.job_opening%rowtype;
  v_staff uuid;
  v_cnic  text;
begin
  select * into a from public.job_application where id = p_application_id and tenant_id = app.auth_tenant_id() for update;
  if not found then
    raise exception 'APPLICATION_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform app.fn_assert_hr(a.campus_id);
  if a.stage <> 'offered' then
    raise exception 'NOT_OFFERED' using errcode = '55000', hint = 'Make an offer before hiring.';
  end if;
  v_cnic := coalesce(a.cnic, nullif(btrim(coalesce(p_cnic, '')), ''));
  if v_cnic is null then
    raise exception 'CNIC_REQUIRED' using errcode = '22023', hint = 'A staff record needs the CNIC.';
  end if;
  select * into j from public.job_opening where id = a.job_opening_id for update;
  if (select count(*) from public.job_application where job_opening_id = j.id and stage = 'hired') >= j.positions then
    raise exception 'POSITIONS_FILLED' using errcode = '55000', hint = 'Every post on this opening is filled.';
  end if;
  insert into public.staff (tenant_id, campus_id, employee_code, cnic, id_document_type, gender, full_name, doj, department_id)
  values (a.tenant_id, a.campus_id, btrim(p_employee_code), v_cnic, 'cnic', p_gender, a.candidate_name,
          coalesce(a.offer_joining_on, current_date), j.department_id)
  returning id into v_staff;
  update public.job_application set stage = 'hired', staff_id = v_staff, updated_at = now() where id = a.id;
  insert into public.job_application_event (tenant_id, campus_id, application_id, from_stage, to_stage, note)
  values (a.tenant_id, a.campus_id, a.id, 'offered', 'hired', 'Staff record created: ' || btrim(p_employee_code));
  return v_staff;
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_appraisal_cycle(p_session_id uuid, p_name text, p_opens_on date, p_closes_on date, p_min_service_days smallint DEFAULT 90)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id uuid;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'hr_manager') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if not exists (select 1 from public.academic_session where id = p_session_id and tenant_id = app.auth_tenant_id()) then
    raise exception 'SESSION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_closes_on < p_opens_on then
    raise exception 'DATES_INVALID' using errcode = '22023';
  end if;
  if exists (select 1 from public.appraisal_cycle where session_id = p_session_id and lower(btrim(name)) = lower(btrim(p_name))) then
    raise exception 'CYCLE_NAME_DUPLICATE' using errcode = '23505';
  end if;
  insert into public.appraisal_cycle (tenant_id, session_id, name, opens_on, closes_on, min_service_days, created_by)
  values (app.auth_tenant_id(), p_session_id, btrim(p_name), p_opens_on, p_closes_on, p_min_service_days, (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$function$;
