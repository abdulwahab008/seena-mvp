-- Audit step 1.14: payroll and leave correctness.
--
-- What was wrong (ids are from ACADEMY_AUDIT.md):
--  HR-05   Unpaid leave that ran across two months was deducted in full in both months.
--  FIN-06  A loan instalment larger than what the month's pay could cover was recorded as fully
--          recovered while the pay was floored at zero: the loan shrank by money nobody received.
--  FIN-07  Nothing could mark a payroll run as paid, so salaries payable never cleared in the
--          accounts (the accounts code already knew what to post for a paid run).
--  HR-04   An employee could cancel an approved leave after taking it and get the whole balance
--          back, and the days stayed marked "on leave" in attendance.

-- ── 1. loan recovery never exceeds what the pay covers (FIN-06) ───────────────────────────────
-- p_max_paisa is what this month's pay can bear. Loans are served oldest first; what is not
-- recovered stays owed and is tried again next month.
drop function if exists public.fn_accrue_loan_recovery(uuid, uuid, date);
create or replace function public.fn_accrue_loan_recovery(
  p_payroll_run_id uuid, p_staff_id uuid, p_period_month date, p_max_paisa bigint default null)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_loan          record;
  v_outstanding   bigint;
  v_due           bigint;
  v_recovery_amt  bigint;
  v_left          bigint := p_max_paisa;   -- null: no limit
  v_total_accrued bigint := 0;
begin
  for v_loan in
    select id, principal_paisa, installment_paisa, total_repaid_paisa
      from public.staff_loan
     where staff_id = p_staff_id
       and status = 'active'
       and repayment_start_month <= p_period_month
     order by disbursed_at asc
  loop
    v_outstanding := greatest(0, v_loan.principal_paisa - v_loan.total_repaid_paisa);
    v_due := least(v_loan.installment_paisa, v_outstanding);
    v_recovery_amt := case when v_left is null then v_due else least(v_due, greatest(v_left, 0)) end;

    if v_recovery_amt > 0 then
      insert into public.staff_loan_recovery (loan_id, payroll_run_id, amount_paisa, notes)
      values (
        v_loan.id, p_payroll_run_id, v_recovery_amt,
        'Payroll deduction for ' || to_char(p_period_month, 'Mon YYYY')
          || case when v_recovery_amt < v_due then ' (part of the instalment: the month''s pay did not cover all of it)' else '' end
      );
      v_total_accrued := v_total_accrued + v_recovery_amt;
      if v_left is not null then
        v_left := v_left - v_recovery_amt;
      end if;
    end if;
  end loop;

  return v_total_accrued;
end;
$$;
revoke all on function public.fn_accrue_loan_recovery(uuid, uuid, date, bigint) from public, anon, authenticated;
grant execute on function public.fn_accrue_loan_recovery(uuid, uuid, date, bigint) to service_role;

-- ── 2. a payroll run can be marked paid (FIN-07) ──────────────────────────────────────────────
alter table public.payroll_run
  add column if not exists paid_on date,
  add column if not exists paid_at timestamptz,
  add column if not exists paid_by uuid references public.app_user(user_id),
  add column if not exists payment_reference text;
comment on column public.payroll_run.paid_on is 'The day the salaries left the bank or the cash box. Set by mark_payroll_run_paid().';

create or replace function public.mark_payroll_run_paid(p_run_id uuid, p_paid_on date default null, p_reference text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r       public.payroll_run%rowtype;
  v_today date := app.fn_karachi_today();
  v_on    date := coalesce(p_paid_on, app.fn_karachi_today());
begin
  select * into r from public.payroll_run where id = p_run_id for update;
  if not found then
    raise exception 'RUN_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform app.fn_assert_payroll_access(array['super_admin', 'owner', 'accountant'], r.tenant_id, r.campus_id);

  if r.status = 'paid' then
    raise exception 'RUN_ALREADY_PAID' using errcode = '55000';
  end if;
  if r.status <> 'locked' then
    raise exception 'RUN_NOT_LOCKED' using errcode = '55000', hint = 'Approve and lock the run before recording its payment.';
  end if;
  if v_on > v_today then
    raise exception 'PAID_DATE_IN_FUTURE' using errcode = '22023';
  end if;
  if v_on < r.period_month then
    raise exception 'PAID_DATE_BEFORE_PERIOD' using errcode = '22023';
  end if;

  -- the status change makes the accounts post "Salaries paid" (payroll_run_gl_post)
  update public.payroll_run
     set status = 'paid', paid_on = v_on, paid_at = now(), paid_by = auth.uid(),
         payment_reference = nullif(btrim(coalesce(p_reference, '')), '')
   where id = p_run_id;
end;
$$;
revoke all on function public.mark_payroll_run_paid(uuid, date, text) from public, anon;
grant execute on function public.mark_payroll_run_paid(uuid, date, text) to authenticated, service_role;

-- ── 3. cancelling approved leave (HR-04) ──────────────────────────────────────────────────────
-- The employee can cancel their own approved leave until the day before it starts. Once it has
-- started, only someone who approves leave (and not the employee) can cancel it. Either way the
-- attendance rows the approval wrote are removed, so the days can be marked for what happened.
create or replace function public.cancel_leave_application(p_application_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_app     public.leave_application%rowtype;
  v_self    boolean;
  v_manager boolean;
begin
  select * into v_app from public.leave_application
   where id = p_application_id and tenant_id = app.auth_tenant_id()
     for update;
  if not found then
    raise exception 'APPLICATION_NOT_FOUND' using errcode = 'P0002';
  end if;
  v_self := exists (select 1 from public.staff where id = v_app.staff_id and user_id = auth.uid());
  v_manager := app.auth_role() in ('super_admin', 'owner', 'principal', 'hr_manager');
  if not v_manager and not v_self then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_app.status <> 'approved' then
    raise exception 'APPLICATION_NOT_APPROVED' using errcode = '55000';
  end if;
  if v_app.from_date <= app.fn_karachi_today() and (v_self or not v_manager) then
    raise exception 'LEAVE_ALREADY_STARTED' using errcode = '55000',
      hint = 'Leave that has started can only be cancelled by HR, the principal or the owner.';
  end if;

  update public.leave_application set status = 'cancelled' where id = p_application_id;

  insert into public.leave_ledger (tenant_id, staff_id, leave_type_id, entry_type, days, reference_id, created_by)
  values (v_app.tenant_id, v_app.staff_id, v_app.leave_type_id, 'hold_release', v_app.working_days, p_application_id, auth.uid());

  delete from public.staff_attendance
   where staff_id = v_app.staff_id
     and att_date between v_app.from_date and v_app.to_date
     and source = 'leave';
end;
$$;


-- ── 4. unpaid leave is deducted in the month it falls in (HR-05) ───────────────────────────────
-- Only the working days of the leave that lie inside the pay period are counted. A leave from
-- the 28th to the 3rd used to take all its days off both months' pay.
CREATE OR REPLACE FUNCTION public.fn_unpaid_days(p_staff_id uuid, p_period_start date, p_period_end date)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_campus_id            uuid;
  v_late_per_absence     int := 3;
  v_absent_count         int := 0;
  v_half_day_count       int := 0;
  v_late_count           int := 0;
  v_unpaid_leave_days    numeric := 0;
  v_unpaid_days          numeric := 0;
begin
  select campus_id into v_campus_id from public.staff where id = p_staff_id;
  if v_campus_id is null then
    return 0;
  end if;

  select late_marks_per_absence into v_late_per_absence
  from public.payroll_config
  where campus_id = v_campus_id;
  v_late_per_absence := coalesce(v_late_per_absence, 3);

  -- 1. Tally staff attendance records (excluding those covered by approved paid leave)
  select
    count(*) filter (where sa.status = 'absent' and not exists (
      select 1 from public.leave_application la
      join public.leave_type lt on lt.id = la.leave_type_id
      where la.staff_id = p_staff_id
        and la.status = 'approved'
        and lt.is_paid = true
        and sa.att_date between la.from_date and la.to_date
    )),
    count(*) filter (where sa.status = 'half_day' and not exists (
      select 1 from public.leave_application la
      join public.leave_type lt on lt.id = la.leave_type_id
      where la.staff_id = p_staff_id
        and la.status = 'approved'
        and lt.is_paid = true
        and sa.att_date between la.from_date and la.to_date
    )),
    count(*) filter (where sa.status = 'late')
  into v_absent_count, v_half_day_count, v_late_count
  from public.staff_attendance sa
  where sa.staff_id = p_staff_id
    and sa.att_date between p_period_start and p_period_end;

  -- 2. Tally approved unpaid leave applications that fall within the period
  select coalesce(sum(
           case when la.is_half_day then la.working_days
                else least(la.working_days,
                           app.working_days_between_unscoped(la.tenant_id, la.campus_id,
                             greatest(la.from_date, p_period_start), least(la.to_date, p_period_end)))
           end), 0)
  into v_unpaid_leave_days
  from public.leave_application la
  join public.leave_type lt on lt.id = la.leave_type_id
  where la.staff_id = p_staff_id
    and la.status = 'approved'
    and lt.is_paid = false
    and la.from_date <= p_period_end
    and la.to_date >= p_period_start;

  -- Compute total unpaid days
  v_unpaid_days := v_absent_count
                 + (v_half_day_count * 0.5)
                 + (floor(v_late_count / v_late_per_absence))
                 + v_unpaid_leave_days;

  return round(v_unpaid_days, 2);
end;
$function$;

-- ── 5. payroll: the loan instalment is taken only as far as the pay covers it (FIN-06) ─────────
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

    -- The take-home floor, where the campus has set one
    if coalesce(v_cfg.net_pay_floor_pct, 0) > 0 and v_gross > 0 then
      v_min_net := round((v_gross::numeric * v_cfg.net_pay_floor_pct) / 100.0)::bigint;
    else
      v_min_net := 0;
    end if;

    -- Audit FIN-06: loans are recovered from what is left after tax and the other deductions,
    -- keeping the floor. What the pay cannot cover stays owed on the loan.
    v_loan_rec := public.fn_accrue_loan_recovery(
      v_run_id, v_staff.id, v_period_month,
      greatest(v_gross - (v_att_ded + v_tax + v_other_ded) - v_min_net, 0));

    -- Net pay calculation
    v_net := greatest(v_gross - (v_att_ded + v_tax + v_loan_rec + v_other_ded), v_min_net);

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

-- ── 6. accounts: the payment voucher carries the day the salaries were paid (FIN-07) ───────────
CREATE OR REPLACE FUNCTION app.fn_gl_post_payroll(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r     public.payroll_run%rowtype;
  v_net bigint; v_tax bigint; v_loan bigint; v_deposit bigint; v_employer bigint;
  v_month text;
begin
  select * into r from public.payroll_run where id = p_id;
  if not found or r.status not in ('locked', 'paid') then
    return;
  end if;
  select coalesce(sum(net_paisa), 0), coalesce(sum(tax_withholding_paisa + other_deductions_paisa), 0), coalesce(sum(loan_recovery_paisa), 0)
    into v_net, v_tax, v_loan
    from public.payroll_run_line where payroll_run_id = p_id;
  select coalesce(sum(r2.amount_paisa), 0) into v_deposit
    from public.staff_loan_recovery r2 join public.staff_loan l on l.id = r2.loan_id
   where r2.payroll_run_id = p_id and l.loan_type = 'security_deposit';
  select coalesce(sum(c.amount_paisa), 0) into v_employer
    from public.payroll_run_line_component c join public.payroll_run_line pl on pl.id = c.line_id
   where pl.payroll_run_id = p_id and c.component_type = 'employer_contribution';
  v_month := to_char(r.period_month, 'Mon YYYY');
  -- Debit is built from the credits so the voucher balances whatever the
  -- line arithmetic; attendance deductions are pay never earned, not a payable.
  perform app.fn_gl_post_system(r.tenant_id, (coalesce(r.locked_at, now()) at time zone 'Asia/Karachi')::date,
    'Salaries for ' || v_month, 'payroll_accrual', r.id,
    jsonb_build_array(
      jsonb_build_object('code', '5000', 'debit', v_net + v_tax + v_loan + v_employer),
      jsonb_build_object('code', '2100', 'credit', v_net, 'memo', 'Net pay'),
      jsonb_build_object('code', '2400', 'credit', v_tax, 'memo', 'Tax and deductions'),
      jsonb_build_object('code', '2400', 'credit', v_employer, 'memo', 'School''s EOBI and PF share'),
      jsonb_build_object('code', '1300', 'credit', v_loan - v_deposit, 'memo', 'Loan recoveries'),
      jsonb_build_object('code', '2300', 'credit', v_deposit, 'memo', 'Staff security deposits')));
  if r.status = 'paid' then
    perform app.fn_gl_post_system(r.tenant_id, coalesce(r.paid_on, (now() at time zone 'Asia/Karachi')::date),
      'Salaries paid for ' || v_month, 'payroll_payment', r.id,
      jsonb_build_array(jsonb_build_object('code', '2100', 'debit', v_net), jsonb_build_object('code', '1010', 'credit', v_net)));
  end if;
end;
$function$;

-- ── 7. the standard salary components apply to any month (found on the way) ────────────────────
-- They are added the first time a campus generates payroll, and their start date defaulted to
-- that day. A school that ran last month's payroll on the 2nd therefore paid nobody: no
-- component was "in effect" in the month being paid. The standard set now starts in 2000.
CREATE OR REPLACE FUNCTION public.seed_default_salary_components(p_tenant_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- 1. BASIC SALARY
  insert into public.salary_component (
    tenant_id, code, name_en, name_ur, component_type, calc_method, calc_value_paisa, is_taxable, prorates_on_absence, effective_from
  ) values (
    p_tenant_id, 'BASIC', 'Basic Salary', 'بنیادی تنخواہ', 'earning', 'fixed_paisa', 0, true, true, date '2000-01-01'
  ) on conflict do nothing;

  -- 2. HOUSE RENT ALLOWANCE (45% of Basic)
  insert into public.salary_component (
    tenant_id, code, name_en, name_ur, component_type, calc_method, calc_pct, is_taxable, prorates_on_absence, effective_from
  ) values (
    p_tenant_id, 'HOUSE_RENT', 'House Rent Allowance', 'کرایہ مکان الاؤنس', 'earning', 'pct_of_basic', 45.0, true, true, date '2000-01-01'
  ) on conflict do nothing;

  -- 3. MEDICAL ALLOWANCE (10% of Basic, exempt under Pakistani tax law up to 10%)
  insert into public.salary_component (
    tenant_id, code, name_en, name_ur, component_type, calc_method, calc_pct, is_taxable, exemption_cap_pct, prorates_on_absence, effective_from
  ) values (
    p_tenant_id, 'MEDICAL', 'Medical Allowance', 'طبی الاؤنس', 'earning', 'pct_of_basic', 10.0, true, 100.0, true, date '2000-01-01'
  ) on conflict do nothing;

  -- 4. CONVEYANCE ALLOWANCE (Fixed 5,000 PKR = 500,000 paisa)
  insert into public.salary_component (
    tenant_id, code, name_en, name_ur, component_type, calc_method, calc_value_paisa, is_taxable, prorates_on_absence, effective_from
  ) values (
    p_tenant_id, 'CONVEYANCE', 'Conveyance Allowance', 'سواری الاؤنس', 'earning', 'fixed_paisa', 500000, true, true, date '2000-01-01'
  ) on conflict do nothing;

  -- 5. DEARNESS ALLOWANCE (Fixed 0)
  insert into public.salary_component (
    tenant_id, code, name_en, name_ur, component_type, calc_method, calc_value_paisa, is_taxable, prorates_on_absence, effective_from
  ) values (
    p_tenant_id, 'DEARNESS', 'Dearness Allowance', 'مہنگائی الاؤنس', 'earning', 'fixed_paisa', 0, true, true, date '2000-01-01'
  ) on conflict do nothing;

  -- 6. EOBI EMPLOYEE CONTRIBUTION (Fixed 260 PKR = 26,000 paisa)
  insert into public.salary_component (
    tenant_id, code, name_en, name_ur, component_type, calc_method, calc_value_paisa, is_taxable, prorates_on_absence, effective_from
  ) values (
    p_tenant_id, 'EOBI_EE', 'EOBI Employee Contribution', 'ای او بی آئی ملازم حصہ', 'deduction', 'fixed_paisa', 26000, false, false, date '2000-01-01'
  ) on conflict do nothing;

  -- 7. EOBI EMPLOYER CONTRIBUTION (Fixed 1,300 PKR = 130,000 paisa)
  insert into public.salary_component (
    tenant_id, code, name_en, name_ur, component_type, calc_method, calc_value_paisa, is_taxable, prorates_on_absence, effective_from
  ) values (
    p_tenant_id, 'EOBI_ER', 'EOBI Employer Contribution', 'ای او بی آئی آجر حصہ', 'employer_contribution', 'fixed_paisa', 130000, false, false, date '2000-01-01'
  ) on conflict do nothing;
end;
$function$;

-- Standard components already added keep whatever a person set. Only a start date that is still
-- the day the row was created (nobody chose it) is moved back.
update public.salary_component
   set effective_from = date '2000-01-01'
 where created_by is null
   and code in ('BASIC', 'HOUSE_RENT', 'MEDICAL', 'CONVEYANCE', 'DEARNESS', 'EOBI_EE', 'EOBI_ER')
   and effective_from in ((created_at at time zone 'UTC')::date, (created_at at time zone 'Asia/Karachi')::date);
