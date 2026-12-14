-- A school moving in hands over a list whose classes and families do not match the school yet.
-- 1. A class the file names that the school does not have is no longer a blocked row: the dry run marks it
--    (normalised.new_class) and the commit makes the class, then its sections, then imports as before.
--    Only the owner or principal can commit such a file, as for new sections; every new-class row also
--    makes a new section, so the existing check covers it.
-- 2. Fathers with no CNIC are matched by phone and name, so siblings share one guardian (sibling discount,
--    one parent-portal login, one SMS) instead of one guardian per child.
set lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.stage_import_rows(p_batch_id uuid, p_rows jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_batch public.import_batch%rowtype;
  v_count int;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'admissions_officer') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_batch from public.import_batch where id = p_batch_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'IMPORT_BATCH_NOT_FOUND' using errcode = 'P0002';
  end if;
  if app.auth_role() not in ('super_admin', 'owner') and not (v_batch.campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_batch.status <> 'validating' then
    raise exception 'IMPORT_BATCH_NOT_OPEN' using errcode = '55000';
  end if;

  with incoming as (
    select
      (r ->> 'row_no')::int                    as row_no,
      coalesce(r -> 'raw', '{}'::jsonb)        as raw,
      coalesce(r -> 'normalised', '{}'::jsonb) as normalised,
      coalesce(r -> 'errors', '[]'::jsonb)     as errors
      from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) as r
  ),
  checked as (
    select
      i.row_no,
      i.raw,
      i.normalised,
      app.fn_merge_row_errors(
        i.errors,
        (
          -- AC: an unresolved class blocks the row. The file layer
          -- resolves the class NAME against the configured catalogue and
          -- writes class_level_id; this is the authoritative re-check that
          -- the id it produced is a real, active class in this tenant.
          select coalesce(jsonb_agg(f.entry), '[]'::jsonb) from (
            select jsonb_build_object(
                     'column', 'class', 'code', 'UNKNOWN_CLASS', 'severity', 'error',
                     'message', format('Unknown class %L - it is not a configured class at this school.',
                                       coalesce(i.raw ->> 'class', ''))
                   ) as entry
             -- Compared as text, not cast to uuid: class_level_id arrives
             -- from the client and a malformed value must produce this
             -- error, not abort the whole chunk with 22P02.
             where nullif(i.normalised ->> 'new_class', '') is null and not exists (
               select 1 from public.class_level cl
                where cl.tenant_id = v_batch.tenant_id
                  and cl.is_active
                  and cl.id::text = i.normalised ->> 'class_level_id'
             )
            union all
            -- FR-A15 established that a soft-deleted student's GR number
            -- stays taken (GR_NUMBER_IN_USE) — so this deliberately does
            -- NOT filter on deleted_at.
            select jsonb_build_object(
                     'column', 'gr_number', 'code', 'GR_IN_USE', 'severity', 'error',
                     'message', format('GR number %L is already on the register.', i.normalised ->> 'gr_number')
                   )
             where nullif(i.normalised ->> 'gr_number', '') is not null
               and exists (
                 select 1 from public.student s
                  where s.tenant_id = v_batch.tenant_id and s.gr_number = i.normalised ->> 'gr_number'
               )
            union all
            -- Mirrors create_student()'s own BFORM_DUPLICATE guard.
            select jsonb_build_object(
                     'column', 'b_form_no', 'code', 'BFORM_IN_USE', 'severity', 'error',
                     'message', format('B-Form number %L already belongs to another student.', i.normalised ->> 'b_form_no')
                   )
             where nullif(i.normalised ->> 'b_form_no', '') is not null
               and exists (
                 select 1 from public.student s
                  where s.tenant_id = v_batch.tenant_id and s.b_form_no = i.normalised ->> 'b_form_no'
               )
          ) as f
        )
      ) as errors
      from incoming i
  )
  insert into public.import_row (batch_id, row_no, raw, normalised, errors, severity)
  select p_batch_id, c.row_no, c.raw, c.normalised, c.errors, app.fn_row_severity(c.errors)
    from checked c;

  get diagnostics v_count = row_count;
  return v_count;
end;
$function$;

CREATE OR REPLACE FUNCTION public.import_guardian_contacts(p_rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id   uuid := app.auth_tenant_id();
  v_row         jsonb;
  v_student     public.student%rowtype;
  v_cnic        text;
  v_digits      text;
  v_phone       text;
  v_name        text;
  v_guardian_id uuid;
  v_linked      int := 0;
  v_errors      jsonb := '[]'::jsonb;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'admissions_officer') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 5000 then
    raise exception 'ROWS_INVALID' using errcode = '22023';
  end if;

  for v_row in select value from jsonb_array_elements(p_rows) loop
    begin
      select * into v_student from public.student
       where tenant_id = v_tenant_id and gr_number = btrim(v_row ->> 'gr_number') and deleted_at is null;
      if not found or (app.auth_role() not in ('super_admin', 'owner') and not (v_student.campus_id = any(app.auth_campus_ids()))) then
        raise exception 'No student has this GR number.';
      end if;
      if exists (select 1 from public.student_guardian where student_id = v_student.id and relationship = 'father' and to_date is null) then
        raise exception 'This student already has a father linked.';
      end if;

      v_cnic := nullif(btrim(coalesce(v_row ->> 'father_cnic', '')), '');
      if v_cnic is not null and length(regexp_replace(v_cnic, '[^0-9]', '', 'g')) <> 13 then
        raise exception 'The father''s CNIC must have 13 digits.';
      end if;
      v_cnic := app.fn_normalize_pk_id(v_cnic);

      v_digits := regexp_replace(coalesce(v_row ->> 'father_phone', ''), '[^0-9]', '', 'g');
      v_phone := case
        when v_digits = '' then null
        when v_digits ~ '^923[0-9]{9}$' then '+' || v_digits
        when v_digits ~ '^03[0-9]{9}$' then '+92' || substr(v_digits, 2)
        when v_digits ~ '^3[0-9]{9}$' then '+92' || v_digits
      end;
      if v_digits <> '' and v_phone is null then
        raise exception 'The father''s phone must be a Pakistani mobile number, e.g. 0300 1234567.';
      end if;
      if v_cnic is null and v_phone is null then
        raise exception 'Give the father''s CNIC or phone number.';
      end if;

      v_name := coalesce(nullif(btrim(coalesce(v_row ->> 'father_name', '')), ''), nullif(btrim(coalesce(v_student.father_name_en, '')), ''));
      if v_name is null then
        raise exception 'Give the father''s name.';
      end if;

      v_guardian_id := null;
      if v_cnic is not null then
        select id into v_guardian_id from public.guardian where tenant_id = v_tenant_id and cnic = v_cnic;
      elsif v_phone is not null then
        -- No CNIC: children are one family when the father's name and phone both match. Phone alone is not
        -- enough, as brothers or a shop often share one number.
        select id into v_guardian_id from public.guardian
         where tenant_id = v_tenant_id and cnic is null and phone_last10 = right(v_phone, 10) and phone_e164 = v_phone
           and lower(btrim(name_en)) = lower(v_name)
         order by created_at
         limit 1;
      end if;
      if v_guardian_id is null then
        insert into public.guardian (tenant_id, cnic, name_en, phone_e164)
        values (v_tenant_id, v_cnic, v_name, v_phone)
        returning id into v_guardian_id;
      elsif v_phone is not null then
        update public.guardian set phone_e164 = coalesce(phone_e164, v_phone) where id = v_guardian_id;
      end if;

      insert into public.student_guardian (tenant_id, student_id, guardian_id, relationship, is_primary, receives_billing)
      values (
        v_tenant_id, v_student.id, v_guardian_id, 'father',
        not exists (select 1 from public.student_guardian where student_id = v_student.id and is_primary and to_date is null),
        true
      );
      v_linked := v_linked + 1;
    exception when others then
      v_errors := v_errors || jsonb_build_object('row', v_row -> 'row', 'gr_number', v_row ->> 'gr_number', 'message', sqlerrm);
    end;
  end loop;

  return jsonb_build_object('linked', v_linked, 'failed', jsonb_array_length(v_errors), 'errors', v_errors);
end;
$function$;

CREATE OR REPLACE FUNCTION public.commit_import_batch(p_batch_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_batch public.import_batch%rowtype;
  v_new   record;
  v_id    uuid;
  v_class record;
  v_code  text;
begin
  select * into v_batch from public.import_batch where id = p_batch_id and tenant_id = app.auth_tenant_id();
  if found and v_batch.status = 'validated' and exists (
    select 1 from public.import_row where batch_id = p_batch_id and severity <> 'error' and nullif(normalised ->> 'new_section', '') is not null
  ) then
    -- Making sections is the owner's or principal's call, as on Classes & Sections.
    if app.auth_role() not in ('super_admin', 'owner', 'principal') then
      raise exception 'SECTION_CREATE_FORBIDDEN' using errcode = '42501';
    end if;
    if app.auth_role() not in ('super_admin', 'owner') and not (v_batch.campus_id = any(app.auth_campus_ids())) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;

    -- Classes the file names that the school does not have yet are made first, so their sections can be.
    for v_class in
      -- Spelled as the first row that names it.
      select distinct on (lower(btrim(normalised ->> 'new_class'))) btrim(normalised ->> 'new_class') as name
        from public.import_row
       where batch_id = p_batch_id and severity <> 'error' and nullif(normalised ->> 'new_class', '') is not null
       order by lower(btrim(normalised ->> 'new_class')), row_no
    loop
      select id into v_id from public.class_level
       where tenant_id = v_batch.tenant_id and is_active and lower(name_en) = lower(v_class.name)
       limit 1;
      if v_id is null then
        v_code := upper(regexp_replace(v_class.name, '[^A-Za-z0-9]', '', 'g'));
        if v_code = '' or exists (select 1 from public.class_level where tenant_id = v_batch.tenant_id and code = v_code) then
          v_code := left(v_code, 10) || '-' || substr(md5(v_class.name), 1, 4);
        end if;
        -- ponytail: placed after the last class; the school moves it up or down on Classes & Sections.
        insert into public.class_level (tenant_id, code, name_en, ordinal)
        values (v_batch.tenant_id, v_code, v_class.name,
                coalesce((select max(ordinal) from public.class_level where tenant_id = v_batch.tenant_id), 0) + 1)
        returning id into v_id;
      end if;
      update public.import_row
         set normalised = normalised || jsonb_build_object('class_level_id', v_id)
       where batch_id = p_batch_id and severity <> 'error' and lower(btrim(normalised ->> 'new_class')) = lower(v_class.name);
    end loop;

    for v_new in
      select (normalised ->> 'class_level_id')::uuid as class_level_id, normalised ->> 'new_section' as name, count(*)::int as students
        from public.import_row
       where batch_id = p_batch_id and severity <> 'error' and nullif(normalised ->> 'new_section', '') is not null
       group by 1, 2
    loop
      select id into v_id from public.class_section
       where campus_id = v_batch.campus_id and session_id = v_batch.session_id
         and class_level_id = v_new.class_level_id and name = v_new.name;
      if v_id is null then
        -- ponytail: 40 seats, or the students it is made for if more; the school adjusts it on Classes & Sections.
        insert into public.class_section (tenant_id, campus_id, session_id, class_level_id, name, capacity)
        values (v_batch.tenant_id, v_batch.campus_id, v_batch.session_id, v_new.class_level_id, v_new.name, least(200, greatest(40, v_new.students)))
        returning id into v_id;
      end if;
      update public.import_row
         set normalised = normalised || jsonb_build_object('section_id', v_id)
       where batch_id = p_batch_id and severity <> 'error'
         and (normalised ->> 'class_level_id')::uuid = v_new.class_level_id and normalised ->> 'new_section' = v_new.name;
    end loop;
  end if;

  return public.commit_import_batch_base(p_batch_id);
end;
$function$;
