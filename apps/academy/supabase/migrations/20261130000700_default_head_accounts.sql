-- With the standard chart in place, a "Utilities" voucher still posted to 5900 Other expenses and a
-- transport fee to 4000 Tuition: the default fee and expense heads were never linked to the
-- matching accounts, and a new owner had no reason to look for "Posting accounts". Setting up
-- the chart now links them, and schools that already have the chart get the same links. A head
-- that already has an account keeps it.

create or replace function app.fn_link_default_head_accounts(p_tenant_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.expense_head h
     set gl_code = m.gl_code
    from (values ('UTILITIES', '5100'), ('REPAIRS', '5400'), ('STATIONERY', '5300'), ('TRANSPORT', '5500'), ('CASH_ADVANCE', '1300')) as m(code, gl_code)
   where h.tenant_id = p_tenant_id and h.code = m.code and nullif(btrim(h.gl_code), '') is null
     and exists (select 1 from public.gl_account a where a.tenant_id = p_tenant_id and a.code = m.gl_code and a.is_active);
  update public.fee_head h
     set gl_code = m.gl_code
    from (values ('ADMISSION', '4100'), ('TRANSPORT', '4200')) as m(code, gl_code)
   where h.tenant_id = p_tenant_id and h.code = m.code and nullif(btrim(h.gl_code), '') is null
     and exists (select 1 from public.gl_account a where a.tenant_id = p_tenant_id and a.code = m.gl_code and a.is_active);
$$;

revoke execute on function app.fn_link_default_head_accounts(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ensure_chart_of_accounts()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_n int;
begin
  perform app.fn_assert_accountant();
  if exists (select 1 from public.gl_account where tenant_id = app.auth_tenant_id()) then
    return 0;
  end if;
  insert into public.gl_account (tenant_id, code, name, type)
  select app.auth_tenant_id(), c.code, c.name, c.type::public.gl_account_type
    from (values
      ('1000', 'Cash in hand', 'asset'), ('1010', 'Bank', 'asset'), ('1100', 'Fees receivable', 'asset'),
      ('1200', 'Stock (uniforms, books)', 'asset'), ('1300', 'Advances to staff', 'asset'), ('1500', 'Furniture and equipment', 'asset'),
      ('1590', 'Accumulated depreciation', 'asset'),
      ('2000', 'Accounts payable', 'liability'), ('2100', 'Salaries payable', 'liability'), ('2200', 'Fees received in advance', 'liability'),
      ('2300', 'Security deposits held', 'liability'), ('2400', 'Tax and EOBI payable', 'liability'),
      ('3000', 'Owner''s capital', 'equity'), ('3100', 'Retained earnings', 'equity'),
      ('4000', 'Tuition fee income', 'income'), ('4100', 'Admission fee income', 'income'), ('4200', 'Transport fee income', 'income'),
      ('4300', 'Sales of uniforms and books', 'income'), ('4800', 'Gain on disposal of assets', 'income'), ('4900', 'Other income', 'income'),
      ('5000', 'Salaries', 'expense'), ('5100', 'Utilities', 'expense'), ('5200', 'Rent', 'expense'),
      ('5300', 'Stationery and supplies', 'expense'), ('5400', 'Repairs and maintenance', 'expense'),
      ('5500', 'Transport running costs', 'expense'), ('5600', 'Cost of goods sold', 'expense'), ('5700', 'Depreciation', 'expense'),
      ('5800', 'Loss on disposal of assets', 'expense'), ('5900', 'Other expenses', 'expense')
    ) as c(code, name, type);
  get diagnostics v_n = row_count;
  perform app.fn_link_default_head_accounts(app.auth_tenant_id());
  return v_n;
end;
$function$;

select count(app.fn_link_default_head_accounts(t.id)) from public.tenant t where exists (select 1 from public.gl_account a where a.tenant_id = t.id);


CREATE OR REPLACE FUNCTION public.seed_default_fee_heads(p_tenant_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if app.auth_role() not in ('super_admin', 'owner', 'accountant') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_tenant_id <> app.auth_tenant_id() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  insert into public.fee_head (tenant_id, code, name_en, name_ur, is_refundable, is_mandatory, default_frequency, created_by) values
    (p_tenant_id, 'TUITION',          'Tuition Fee',      'فیس تعلیم',        false, true,  'monthly',  auth.uid()),
    (p_tenant_id, 'ADMISSION',        'Admission Fee',    'داخلہ فیس',        false, false, 'one_time', auth.uid()),
    (p_tenant_id, 'EXAM',             'Examination Fee',  'امتحانی فیس',      false, false, 'quarterly', auth.uid()),
    (p_tenant_id, 'TRANSPORT',        'Transport Fee',    'ٹرانسپورٹ فیس',    false, false, 'monthly',  auth.uid()),
    (p_tenant_id, 'LAB',              'Laboratory Fee',   'لیبارٹری فیس',     false, false, 'quarterly', auth.uid()),
    (p_tenant_id, 'SPORTS',           'Sports Fee',       'کھیل فیس',         false, false, 'annual',   auth.uid()),
    (p_tenant_id, 'SECURITY_DEPOSIT', 'Security Deposit', 'ضمانتی رقم',       true,  false, 'one_time', auth.uid()),
    (p_tenant_id, 'ANNUAL',           'Annual Fund',      'سالانہ فنڈ',       false, false, 'annual',   auth.uid());
  perform app.fn_link_default_head_accounts(p_tenant_id);
end;
$function$;
