-- A reprint keeps the issued lines, but must state the same balance as the counter.
-- Use one snapshot for the document, the current dues and the live receipt references.
begin;

create or replace function public.portal_challan_payload(p_challan_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_dues record;
  v_receipts jsonb;
begin
  if not app.fn_can_view_challan(p_challan_id) then
    raise exception 'CHALLAN_NOT_FOUND' using errcode = 'P0002';
  end if;

  select status, allocated_paisa, pay_now_paisa, under_reconciliation
    into v_dues from public.v_portal_dues where challan_id = p_challan_id;
  if not found then
    raise exception 'CHALLAN_NOT_FOUND' using errcode = 'P0002';
  end if;

  select coalesce(jsonb_agg(r.receipt_no order by r.created_at, r.id), '[]'::jsonb)
    into v_receipts
    from public.fee_receipt r
    join public.fee_payment p on p.id = r.payment_id
   where r.voided_at is null and p.reversed_at is null
     and exists (select 1 from public.fee_payment_allocation a
                  where a.payment_id = p.id and a.challan_id = p_challan_id);

  return app.fn_challan_payload(p_challan_id) || jsonb_build_object(
    'payment', jsonb_build_object(
      'status', v_dues.status,
      'paid_paisa', v_dues.allocated_paisa,
      'due_paisa', case when v_dues.status = 'paid' then 0 else v_dues.pay_now_paisa end,
      'pending', v_dues.under_reconciliation,
      'receipts', v_receipts
    )
  );
end;
$$;
revoke execute on function public.portal_challan_payload(uuid) from public, anon;
grant execute on function public.portal_challan_payload(uuid) to authenticated;

commit;
