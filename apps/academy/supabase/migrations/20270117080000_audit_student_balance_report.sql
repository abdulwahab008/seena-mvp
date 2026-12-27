-- Audit step 3.33b (HR-23): a report with the student, the class and the balance together.
--
-- What was wrong (ACADEMY_AUDIT.md, HR-23): the report builder had three sets of data. Student
-- Enrolment had the class but no money; Fee Ledger had every entry but no balance; Exam
-- Results had neither. "Who owes what, by class" could not be built: the office exported two
-- reports and joined them by hand.
--
-- "Student Balances" is one row per enrolment: who the student is, where they sit, what was
-- charged, what was paid or credited, what is still due, how many challans are unpaid and the
-- oldest unpaid due date. The balance is the same figure as the student profile and the fee
-- screens show (ledger debits less credits, leaving out entries of deleted challans). It is
-- read with the caller's own rights, so the fee-data rules decide whose rows appear; the set is
-- offered to the roles that handle fees.
-- A deleted challan is hidden from every reader by the fee-data rules, so a view that reads
-- with the caller's rights cannot tell that a ledger entry belongs to one. This answers only
-- that question, for a challan of the caller's own school (background work has no school in
-- its session and is not narrowed).
create or replace function app.fn_challan_is_deleted(p_challan_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.fee_challan c
     where c.id = p_challan_id
       and c.deleted_at is not null
       and (app.auth_tenant_id() is null or c.tenant_id = app.auth_tenant_id())
  );
$$;
revoke all on function app.fn_challan_is_deleted(uuid) from public, anon;
grant execute on function app.fn_challan_is_deleted(uuid) to authenticated, service_role;

create view public.v_ds_student_balance with (security_invoker = true) as
select e.tenant_id, e.campus_id,
       st.gr_number, st.name_en as student_name, st.father_name_en as father_name, st.status::text as student_status,
       cl.code as class_code, cl.name_en as class_name, sec.name as section_name, e.roll_no,
       e.status::text as enrolment_status, se.name as session_name, ca.name as campus_name,
       g.name_en as guardian_name, g.phone_e164 as guardian_phone,
       coalesce(b.charged_paisa, 0)::bigint as charged_paisa,
       coalesce(b.credited_paisa, 0)::bigint as credited_paisa,
       coalesce(b.balance_paisa, 0)::bigint as balance_paisa,
       coalesce(c.unpaid_challans, 0) as unpaid_challans,
       c.oldest_due_date
  from public.enrolment e
  join public.student st on st.id = e.student_id
  join public.class_level cl on cl.id = e.class_level_id
  join public.class_section sec on sec.id = e.section_id
  join public.academic_session se on se.id = e.session_id
  join public.campus ca on ca.id = e.campus_id
  left join lateral (
    select gg.name_en, gg.phone_e164
      from public.student_guardian sg join public.guardian gg on gg.id = sg.guardian_id
     where sg.student_id = st.id and sg.to_date is null order by sg.is_primary desc, sg.priority asc limit 1
  ) g on true
  left join lateral (
    select sum(case when l.direction = 'debit' then l.amount_paisa else 0 end) as charged_paisa,
           sum(case when l.direction = 'credit' then l.amount_paisa else 0 end) as credited_paisa,
           sum(case when l.direction = 'debit' then l.amount_paisa else -l.amount_paisa end) as balance_paisa
      from public.fee_ledger l
     where l.enrolment_id = e.id
       and not app.fn_challan_is_deleted(coalesce(l.challan_id, case when l.source_type = 'fee_challan' then l.source_id end))
  ) b on true
  left join lateral (
    select count(*)::int as unpaid_challans, min(ch.due_date) as oldest_due_date
      from public.fee_challan ch
     where ch.enrolment_id = e.id and ch.deleted_at is null and ch.status in ('unpaid', 'part_paid')
  ) c on true
 where e.deleted_at is null;

revoke all on public.v_ds_student_balance from public, anon;
grant select on public.v_ds_student_balance to authenticated, service_role;

insert into public.report_dataset (dataset_key, display_name, base_view, allowed_roles, columns, allowed_columns_json) values
  ('ds_student_balance', 'Student Balances', 'v_ds_student_balance', array['owner', 'super_admin', 'principal', 'accountant'], '[]'::jsonb,
   '[{"key":"gr_number","label":"GR number","type":"text"},{"key":"student_name","label":"Student name","type":"text"},
     {"key":"father_name","label":"Father name","type":"text"},{"key":"student_status","label":"Student status","type":"text"},
     {"key":"class_code","label":"Class code","type":"text"},{"key":"class_name","label":"Class","type":"text"},
     {"key":"section_name","label":"Section","type":"text"},{"key":"roll_no","label":"Roll no","type":"int"},
     {"key":"enrolment_status","label":"Enrolment status","type":"text"},{"key":"session_name","label":"Session","type":"text"},
     {"key":"campus_name","label":"Campus","type":"text"},{"key":"guardian_name","label":"Guardian","type":"text"},
     {"key":"guardian_phone","label":"Guardian phone","type":"text","roles":["owner","super_admin","principal"]},
     {"key":"charged_paisa","label":"Charged (PKR)","type":"money"},{"key":"credited_paisa","label":"Paid and credited (PKR)","type":"money"},
     {"key":"balance_paisa","label":"Balance due (PKR)","type":"money"},{"key":"unpaid_challans","label":"Unpaid challans","type":"int"},
     {"key":"oldest_due_date","label":"Oldest unpaid due date","type":"date"}]'::jsonb)
on conflict (dataset_key) do update
  set display_name = excluded.display_name,
      base_view = excluded.base_view,
      allowed_roles = excluded.allowed_roles,
      allowed_columns_json = excluded.allowed_columns_json;
-- the dataset's `columns` (what exports and the personal-data check see) is the whole list
update public.report_dataset set columns = allowed_columns_json where dataset_key = 'ds_student_balance';
