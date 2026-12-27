-- Admission fees taken at the walk-in desk or counter never reached the books: there was no
-- posting for admission_fee_payment, so cash in hand and admission fee income (4100) were short
-- by every admission fee. A received (reconciled) admission fee now posts Dr Cash or Bank,
-- Cr 4100, and "post history" picks up the ones already taken.

alter table public.journal_entry drop constraint journal_entry_source_kind_check;
alter table public.journal_entry add constraint journal_entry_source_kind_check
  check (source_kind in ('fee_payment', 'expense_voucher', 'payroll_accrual', 'payroll_payment', 'inv_sale', 'petty_cash', 'opening', 'year_close',
                         'staff_loan', 'staff_loan_recovery', 'asset_purchase', 'asset_improvement', 'asset_depreciation', 'asset_disposal',
                         'admission_fee'));

create or replace function app.fn_gl_post_admission_fee(p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.admission_fee_payment%rowtype;
begin
  select * into p from public.admission_fee_payment where id = p_id;
  if not found or p.status <> 'reconciled' or p.mode = 'adjustment' then
    return null;
  end if;
  return app.fn_gl_post_system(p.tenant_id, (p.recorded_at at time zone 'Asia/Karachi')::date,
    'Admission fee received' || coalesce(' · ' || p.receipt_no, ''), 'admission_fee', p.id,
    jsonb_build_array(
      jsonb_build_object('code', case p.mode when 'cash' then '1000' else '1010' end, 'debit', p.amount_paisa),
      jsonb_build_object('code', '4100', 'credit', p.amount_paisa, 'memo', 'Admission fee')));
end;
$$;

CREATE OR REPLACE FUNCTION app.tg_gl_post()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  case tg_table_name
    when 'fee_payment' then perform app.fn_gl_post_fee_payment(new.id);
    when 'expense_voucher' then perform app.fn_gl_post_expense_voucher(new.id);
    when 'payroll_run' then perform app.fn_gl_post_payroll(new.id);
    when 'inv_sale' then perform app.fn_gl_post_inv_sale(new.id);
    when 'petty_cash_txn' then perform app.fn_gl_post_petty_cash(new.id);
    when 'staff_loan' then perform app.fn_gl_post_staff_loan(new.id);
    when 'staff_loan_recovery' then perform app.fn_gl_post_staff_loan_recovery(new.id);
    when 'asset' then perform app.fn_gl_post_asset_purchase(new.id);
    when 'asset_maintenance' then perform app.fn_gl_post_asset_improvement(new.id);
    when 'asset_depreciation_entry' then perform app.fn_gl_post_asset_depreciation(new.id);
    when 'asset_disposal' then perform app.fn_gl_post_asset_disposal(new.id);
    when 'admission_fee_payment' then perform app.fn_gl_post_admission_fee(new.id);
  end case;
  return null;
end;
$function$;

create trigger admission_fee_payment_gl_post after insert or update of status on public.admission_fee_payment
  for each row when (new.status = 'reconciled') execute function app.tg_gl_post();

CREATE OR REPLACE FUNCTION public.post_ledger_backfill()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid := app.auth_tenant_id();
  v_before int;
  v_after  int;
  r record;
begin
  perform app.fn_assert_accountant();
  select count(*) into v_before from public.journal_entry where tenant_id = v_tenant and source_kind is not null;
  for r in select id from public.fee_payment where tenant_id = v_tenant order by value_date, received_at loop
    perform app.fn_gl_post_fee_payment(r.id);
  end loop;
  for r in select id from public.expense_voucher where tenant_id = v_tenant and status = 'paid' order by paid_at loop
    perform app.fn_gl_post_expense_voucher(r.id);
  end loop;
  for r in select id from public.payroll_run where tenant_id = v_tenant and status in ('locked', 'paid') order by period_month loop
    perform app.fn_gl_post_payroll(r.id);
  end loop;
  for r in select id from public.inv_sale where tenant_id = v_tenant order by sold_at loop
    perform app.fn_gl_post_inv_sale(r.id);
  end loop;
  for r in select id from public.petty_cash_txn where tenant_id = v_tenant order by created_at loop
    perform app.fn_gl_post_petty_cash(r.id);
  end loop;
  for r in select id from public.staff_loan where tenant_id = v_tenant order by disbursed_at, created_at loop
    perform app.fn_gl_post_staff_loan(r.id);
  end loop;
  for r in select x.id from public.staff_loan_recovery x join public.staff_loan l on l.id = x.loan_id
            where l.tenant_id = v_tenant and x.payroll_run_id is null order by x.recovered_at loop
    perform app.fn_gl_post_staff_loan_recovery(r.id);
  end loop;
  for r in select id from public.asset where tenant_id = v_tenant order by purchased_on, created_at loop
    perform app.fn_gl_post_asset_purchase(r.id);
  end loop;
  for r in select id from public.asset_maintenance where tenant_id = v_tenant and is_capitalised order by reported_on, created_at loop
    perform app.fn_gl_post_asset_improvement(r.id);
  end loop;
  for r in select id from public.asset_depreciation_entry where tenant_id = v_tenant order by period, posted_at loop
    perform app.fn_gl_post_asset_depreciation(r.id);
  end loop;
  for r in select id from public.asset_disposal where tenant_id = v_tenant order by disposed_on loop
    perform app.fn_gl_post_asset_disposal(r.id);
  end loop;
  for r in select id from public.admission_fee_payment where tenant_id = v_tenant and status = 'reconciled' order by recorded_at loop
    perform app.fn_gl_post_admission_fee(r.id);
  end loop;
  select count(*) into v_after from public.journal_entry where tenant_id = v_tenant and source_kind is not null;
  return v_after - v_before;
end;
$function$;
