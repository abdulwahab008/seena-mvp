-- Audit step 3.33b (HR-12): what the leave ledger needs before the yearly job.
--
-- period_key says which year or month an automatic entry is for ('2027' for the yearly grant
-- and for the lapse that closed 2027, '2027-03' for a monthly accrual), so that the job can
-- never write the same one twice. Entries made by hand have none.
set lock_timeout = '5s';

alter table public.leave_ledger add column if not exists period_key text;

comment on column public.leave_ledger.period_key is
  'For automatic entries: the leave year (2027) of a yearly grant or of a lapse, or the month (2027-03) of a monthly accrual. Null for entries made by hand or by a leave application.';

-- Grants made before this step carry no key. The first grant each person received for each
-- leave type in a calendar year (Pakistan time) was that year's grant; it is marked as such,
-- so the job does not give this year's leave a second time.
update public.leave_ledger l
   set period_key = extract(year from (l.created_at at time zone 'Asia/Karachi'))::int::text
 where l.entry_type = 'grant'
   and l.period_key is null
   and l.id = (
     select f.id
       from public.leave_ledger f
      where f.staff_id = l.staff_id
        and f.leave_type_id = l.leave_type_id
        and f.entry_type = 'grant'
        and extract(year from (f.created_at at time zone 'Asia/Karachi')) = extract(year from (l.created_at at time zone 'Asia/Karachi'))
      order by f.created_at, f.id
      limit 1
   )
   and not exists (
     select 1 from public.leave_ledger k
      where k.staff_id = l.staff_id and k.leave_type_id = l.leave_type_id and k.entry_type = 'grant'
        and k.period_key = extract(year from (l.created_at at time zone 'Asia/Karachi'))::int::text
   );
