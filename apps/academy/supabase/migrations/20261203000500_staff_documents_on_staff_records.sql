-- Qualifications and compliance documents belong to a staff RECORD, not only to a login.
--
-- staff_document and staff_qualification were keyed to app_user, so a staff member registered
-- for HR and payroll without a login (or imported in bulk) could never have a qualification or a
-- CNIC copy on file, and the pickers showed only people who could sign in. Both tables now carry
-- staff_record_id (public.staff); staff_id (the login) stays where there is one, so a teacher still
-- sees and adds their own, and assign_subject_teacher() still finds a teacher's qualifications.
--
-- Every function keeps its signature. p_staff_id may now be either a staff record id or a login id;
-- app.fn_staff_ref() resolves it to both.

alter table public.staff_document add column staff_record_id uuid references public.staff(id) on delete cascade;
alter table public.staff_qualification add column staff_record_id uuid references public.staff(id) on delete cascade;

update public.staff_document d set staff_record_id = s.id
  from public.staff s where s.user_id = d.staff_id and s.tenant_id = d.tenant_id and d.staff_record_id is null;
update public.staff_qualification q set staff_record_id = s.id
  from public.staff s where s.user_id = q.staff_id and s.tenant_id = q.tenant_id and q.staff_record_id is null;

alter table public.staff_document alter column staff_id drop not null;
alter table public.staff_qualification alter column staff_id drop not null;
alter table public.staff_document add constraint chk_staff_document_owner check (staff_id is not null or staff_record_id is not null);
alter table public.staff_qualification add constraint chk_staff_qualification_owner check (staff_id is not null or staff_record_id is not null);

create index idx_staff_document_record on public.staff_document (staff_record_id);
create index idx_staff_qualification_record on public.staff_qualification (staff_record_id);

-- A staff record id or a login id, in the caller's school, to (record, login). Either may be null:
-- a record without a login, or a login (an owner, say) with no staff record.
create or replace function app.fn_staff_ref(p_id uuid, p_tenant uuid, out record_id uuid, out user_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  select s.id, s.user_id into record_id, user_id from public.staff s where s.id = p_id and s.tenant_id = p_tenant;
  if found then return; end if;
  select s.id into record_id from public.staff s where s.user_id = p_id and s.tenant_id = p_tenant limit 1;
  if exists (select 1 from public.app_user u where u.user_id = p_id and u.tenant_id = p_tenant) then
    user_id := p_id;
  end if;
end;
$$;
revoke execute on function app.fn_staff_ref(uuid, uuid) from public, anon;

-- Reading your own: by login, or through the staff record your login is linked to.
drop policy if exists staff_document_read on public.staff_document;
create policy staff_document_read on public.staff_document
  for select to authenticated
  using (
    tenant_id = app.auth_tenant_id()
    and (
      app.auth_role() in ('super_admin', 'owner', 'principal', 'hr_manager')
      or staff_id = (select auth.uid())
      or exists (select 1 from public.staff s where s.id = staff_document.staff_record_id and s.user_id = (select auth.uid()))
    )
  );

drop policy if exists qualification_self_read on public.staff_qualification;
create policy qualification_self_read on public.staff_qualification
  for select to authenticated
  using (
    tenant_id = app.auth_tenant_id()
    and (staff_id = (select auth.uid())
         or exists (select 1 from public.staff s where s.id = staff_qualification.staff_record_id and s.user_id = (select auth.uid())))
  );

create or replace function public.add_staff_document(p_staff_id uuid, p_label text, p_storage_path text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id uuid := app.auth_tenant_id();
  v_ref       record;
  v_id        uuid;
begin
  select * into v_ref from app.fn_staff_ref(p_staff_id, v_tenant_id);
  if v_ref.record_id is null and v_ref.user_id is null then
    raise exception 'STAFF_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'hr_manager') and v_ref.user_id is distinct from auth.uid() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  insert into public.staff_document (tenant_id, staff_id, staff_record_id, label, storage_path, uploaded_by)
  values (v_tenant_id, v_ref.user_id, v_ref.record_id, p_label, p_storage_path, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.add_staff_compliance_document(
  p_staff_id uuid, p_document_type text, p_expires_on date, p_label text default null, p_storage_path text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.auth_tenant_id();
  v_ref    record;
  v_label  text;
  v_id     uuid;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'hr_manager') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_ref from app.fn_staff_ref(p_staff_id, v_tenant);
  if v_ref.record_id is null and v_ref.user_id is null then
    raise exception 'STAFF_NOT_FOUND' using errcode = 'P0002';
  end if;
  select coalesce(nullif(btrim(p_label), ''), p.label) into v_label
    from public.document_type_policy p where p.tenant_id = v_tenant and p.document_type = p_document_type;
  if v_label is null then
    raise exception 'DOCUMENT_TYPE_UNKNOWN' using errcode = '22023';
  end if;
  insert into public.staff_document (tenant_id, staff_id, staff_record_id, label, storage_path, uploaded_by, document_type, expires_on)
  values (v_tenant, v_ref.user_id, v_ref.record_id, v_label, p_storage_path, (select auth.uid()), p_document_type, p_expires_on)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.add_staff_qualification(
  p_staff_id uuid, p_level public.qualification_level, p_discipline text, p_institution text,
  p_year_completed smallint, p_document_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id uuid := app.auth_tenant_id();
  v_ref       record;
  v_id        uuid;
begin
  select * into v_ref from app.fn_staff_ref(p_staff_id, v_tenant_id);
  if v_ref.record_id is null and v_ref.user_id is null then
    raise exception 'STAFF_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'hr_manager') and v_ref.user_id is distinct from auth.uid() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  insert into public.staff_qualification (tenant_id, staff_id, staff_record_id, level, discipline, institution, year_completed, document_id)
  values (v_tenant_id, v_ref.user_id, v_ref.record_id, p_level, p_discipline, p_institution, p_year_completed, p_document_id)
  returning id into v_id;
  return v_id;
end;
$$;

-- Accepts a login id (assign_subject_teacher passes one) or a staff record id.
create or replace function public.staff_highest_qualification(p_staff_id uuid)
returns public.qualification_level
language sql
stable
security definer
set search_path = ''
as $$
  select q.level from public.staff_qualification q, app.fn_staff_ref(p_staff_id, app.auth_tenant_id()) r
   where q.tenant_id = app.auth_tenant_id()
     and (q.staff_id = p_staff_id or q.staff_record_id = p_staff_id or (r.record_id is not null and q.staff_record_id = r.record_id))
   order by array_position(
     array['matric', 'intermediate', 'diploma', 'certification', 'bachelor', 'master', 'mphil', 'phd']::public.qualification_level[],
     q.level
   ) desc
   limit 1;
$$;

create or replace function public.verify_staff_qualification(p_qualification_id uuid, p_status public.qualification_verification_status)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id uuid := app.auth_tenant_id();
  v_qual      public.staff_qualification%rowtype;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'hr_manager') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_status not in ('verified', 'rejected') then
    raise exception 'INVALID_STATUS' using errcode = '23514';
  end if;

  select * into v_qual from public.staff_qualification where id = p_qualification_id and tenant_id = v_tenant_id;
  if not found then
    raise exception 'QUALIFICATION_NOT_FOUND' using errcode = 'P0002';
  end if;
  -- Nobody verifies their own, whether it was filed against their login or their staff record.
  if v_qual.staff_id = auth.uid()
     or exists (select 1 from public.staff s where s.id = v_qual.staff_record_id and s.user_id = auth.uid()) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  update public.staff_qualification
     set verification_status = p_status, verified_by = auth.uid(), verified_at = clock_timestamp()
   where id = p_qualification_id;
end;
$$;

create or replace function public.check_staff_document_expiry(p_today date default null, p_tenant uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today      date := coalesce(p_today, app.fn_karachi_today());
  v_thresholds smallint[] := array[0, 7, 14, 30, 60];
  r            record;
  v_threshold  smallint;
  v_reminder   uuid;
  v_message    uuid;
  v_created    integer := 0;
begin
  for r in
    select d.id as doc_id, d.tenant_id, d.document_type, d.expires_on, s.id as staff_id, s.user_id, s.campus_id, s.full_name, c.mobile
      from public.staff_document d
      join public.staff s on s.id = d.staff_record_id and s.tenant_id = d.tenant_id
      left join public.staff_private_contact c on c.staff_id = s.id
     where d.expires_on is not null
       and d.document_type is not null
       and s.employment_status <> 'exited'
       and (p_tenant is null or d.tenant_id = p_tenant)
       and d.expires_on - v_today <= 60
       -- only the newest document of a type matters: an older, replaced one never nags
       and d.expires_on = (select max(d2.expires_on) from public.staff_document d2 where d2.staff_record_id = d.staff_record_id and d2.document_type = d.document_type)
  loop
    select min(t) into v_threshold from unnest(v_thresholds) t where t >= greatest(r.expires_on - v_today, 0);

    insert into public.staff_document_reminder (tenant_id, document_id, threshold_days)
    values (r.tenant_id, r.doc_id, v_threshold)
    on conflict (document_id, threshold_days) do nothing
    returning id into v_reminder;

    if v_reminder is not null then
      v_created := v_created + 1;
      v_message := null;
      if r.mobile is not null and btrim(r.mobile) <> '' then
        insert into public.message (tenant_id, campus_id, recipient_type, recipient_id, recipient_phone, channel, body, idempotency_key, metadata)
        values (
          r.tenant_id, r.campus_id, 'staff', r.user_id, r.mobile, 'sms',
          format('Reminder: your %s %s on %s. Please give the renewed document to HR.',
                 replace(r.document_type, '_', ' '),
                 case when r.expires_on < v_today then 'expired' else 'expires' end,
                 to_char(r.expires_on, 'DD Mon YYYY')),
          format('staffdoc:%s:%s', r.doc_id, v_threshold),
          jsonb_build_object('kind', 'staff_document_expiry', 'document_id', r.doc_id, 'threshold_days', v_threshold)
        )
        on conflict (tenant_id, idempotency_key) where idempotency_key is not null do nothing
        returning id into v_message;
        if v_message is not null then
          update public.staff_document_reminder set message_id = v_message where id = v_reminder;
        end if;
      end if;
    end if;
    v_reminder := null;
  end loop;
  return v_created;
end;
$$;

create or replace view public.v_staff_compliance with (security_invoker = true) as
select
  s.id as staff_id, s.tenant_id, s.campus_id, s.employee_code, s.full_name, s.user_id,
  coalesce(x.expired, '{}'::text[]) as expired_types,
  coalesce(x.missing, '{}'::text[]) as missing_types,
  case
    when cardinality(coalesce(x.expired, '{}'::text[])) > 0 then 'non_compliant'
    when cardinality(coalesce(x.missing, '{}'::text[])) > 0 then 'incomplete'
    else 'compliant'
  end as compliance_status
from public.staff s
left join lateral (
  select
    array_agg(p.document_type order by p.document_type) filter (where lat.latest_expiry is not null and lat.latest_expiry < app.fn_karachi_today()) as expired,
    array_agg(p.document_type order by p.document_type) filter (where lat.latest_expiry is null) as missing
  from public.document_type_policy p
  left join lateral (
    select max(d.expires_on) as latest_expiry
      from public.staff_document d
     where d.staff_record_id = s.id and d.document_type = p.document_type and d.expires_on is not null
  ) lat on true
  where p.tenant_id = s.tenant_id and p.is_mandatory
    and (cardinality(p.applies_to_contract_types) = 0 or s.contract_type = any (p.applies_to_contract_types))
) x on true
where s.employment_status <> 'exited'
  and (app.auth_role() in ('super_admin', 'owner', 'principal', 'hr_manager') or s.user_id = (select auth.uid()));

-- Staff read the file of their own document, by login or through their staff record.
drop policy if exists staff_docs_read on storage.objects;
create policy staff_docs_read on storage.objects for select to authenticated
  using (bucket_id = 'staff-docs' and exists (
    select 1 from public.staff_document sd
     where sd.storage_path = objects.name and sd.tenant_id = app.auth_tenant_id()
       and (sd.staff_id = auth.uid()
            or exists (select 1 from public.staff s where s.id = sd.staff_record_id and s.user_id = auth.uid()))));
