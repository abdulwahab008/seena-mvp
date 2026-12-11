-- Audit step 3.35 (ARCH-07, PERF-05): one database call per save, one per page.
--
-- ARCH-07. Three saves were several writes sent one after another from the server code. A failure
-- between two of them left half a record: a published circular without its audience, a message
-- template with no version, a member of staff with a salary but no contract. Each is now one function,
-- so the writes succeed or fail together.
--
-- PERF-05. Several pages asked the same question once per row (a challan, a role, a child, a dataset),
-- or read a whole table a thousand rows at a time to count it. Each now asks once.
--
-- Every function here runs with the caller's rights (no "security definer"): the row rules of the
-- tables, and the checks inside the functions they call, decide what the caller may do, exactly as
-- they did when the same statements came from the server code.

-- ═══ ARCH-07: a circular, its attachments and its audience ═══════════════════
create function public.create_circular(
  p_title       text,
  p_body_en     text        default null,
  p_body_ur     text        default null,
  p_campus_id   uuid        default null,
  p_publish_at  timestamptz default null,
  p_expires_at  timestamptz default null,
  p_status      text        default 'draft',
  p_attachments jsonb       default '[]'::jsonb,
  p_segment_ids uuid[]      default '{}'::uuid[]
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_id          uuid;
  v_attachments jsonb := coalesce(p_attachments, '[]'::jsonb);
begin
  if jsonb_typeof(v_attachments) <> 'array' then
    raise exception 'ATTACHMENTS_INVALID' using errcode = '22023';
  end if;
  if coalesce(p_status, 'draft') not in ('draft', 'published') then
    raise exception 'STATUS_INVALID: a new circular is a draft or published' using errcode = '22023';
  end if;

  insert into public.circular (title, body_en, body_ur, campus_id, publish_at, expires_at, status, created_by)
  values (
    btrim(p_title),
    nullif(btrim(coalesce(p_body_en, '')), ''),
    nullif(btrim(coalesce(p_body_ur, '')), ''),
    p_campus_id,
    coalesce(p_publish_at, clock_timestamp()),
    p_expires_at,
    coalesce(p_status, 'draft'),
    (select auth.uid())
  )
  returning id into v_id;

  insert into public.circular_attachment (circular_id, storage_path, file_name, mime_type, size_bytes)
  select v_id, a ->> 'storage_path', a ->> 'file_name', a ->> 'mime_type', (a ->> 'size_bytes')::bigint
    from jsonb_array_elements(v_attachments) with ordinality as t(a, ord)
   order by t.ord;

  insert into public.circular_audience (circular_id, segment_id)
  select v_id, s.segment_id
    from (select distinct unnest(coalesce(p_segment_ids, '{}'::uuid[])) as segment_id) s;

  return v_id;
end;
$$;

revoke execute on function public.create_circular(text, text, text, uuid, timestamptz, timestamptz, text, jsonb, uuid[]) from public, anon;
grant execute on function public.create_circular(text, text, text, uuid, timestamptz, timestamptz, text, jsonb, uuid[]) to authenticated;

comment on function public.create_circular(text, text, text, uuid, timestamptz, timestamptz, text, jsonb, uuid[]) is
  'A circular with its attachments and audience in one transaction. Runs with the caller''s rights.';

-- ═══ ARCH-07: a message template and its first version ═══════════════════════
create function public.create_message_template(
  p_name            text,
  p_audience_entity public.comm_recipient_type,
  p_body_en         text,
  p_category        text default 'general',
  p_description     text default null,
  p_body_ur         text default null,
  p_sms_encoding    text default 'auto',
  p_message_class   text default 'transactional'
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_tenant   uuid := (select app.auth_tenant_id());
  v_template uuid;
  v_version  uuid;
begin
  if v_tenant is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if nullif(btrim(coalesce(p_name, '')), '') is null or nullif(btrim(coalesce(p_body_en, '')), '') is null then
    raise exception 'TEMPLATE_INCOMPLETE: a template needs a name and an English text' using errcode = '22023';
  end if;

  insert into public.message_template (tenant_id, name, audience_entity, category, description, is_active)
  values (v_tenant, btrim(p_name), p_audience_entity, coalesce(nullif(btrim(coalesce(p_category, '')), ''), 'general'),
          nullif(btrim(coalesce(p_description, '')), ''), true)
  returning id into v_template;

  insert into public.message_template_version (template_id, version_no, message_class, body_en, body_ur, sms_encoding, is_published, change_summary)
  values (v_template, 1, coalesce(p_message_class, 'transactional'), btrim(p_body_en),
          nullif(btrim(coalesce(p_body_ur, '')), ''), coalesce(p_sms_encoding, 'auto'), false, 'Initial draft')
  returning id into v_version;

  return jsonb_build_object('template_id', v_template, 'version_id', v_version);
end;
$$;

revoke execute on function public.create_message_template(text, public.comm_recipient_type, text, text, text, text, text, text) from public, anon;
grant execute on function public.create_message_template(text, public.comm_recipient_type, text, text, text, text, text, text) to authenticated;

-- The next version number is read and used in one statement, with the template row locked, so two
-- people saving at once cannot both be given "version 3".
create function public.add_message_template_version(
  p_template_id    uuid,
  p_body_en        text,
  p_body_ur        text default null,
  p_sms_encoding   text default 'auto',
  p_message_class  text default 'transactional',
  p_change_summary text default null
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_no      int;
  v_version uuid;
begin
  perform 1 from public.message_template t where t.id = p_template_id for update;
  if not found then
    raise exception 'TEMPLATE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if nullif(btrim(coalesce(p_body_en, '')), '') is null then
    raise exception 'TEMPLATE_INCOMPLETE: a version needs an English text' using errcode = '22023';
  end if;

  select coalesce(max(v.version_no), 0) + 1 into v_no
    from public.message_template_version v where v.template_id = p_template_id;

  insert into public.message_template_version (template_id, version_no, message_class, body_en, body_ur, sms_encoding, is_published, change_summary)
  values (p_template_id, v_no, coalesce(p_message_class, 'transactional'), btrim(p_body_en),
          nullif(btrim(coalesce(p_body_ur, '')), ''), coalesce(p_sms_encoding, 'auto'), false,
          coalesce(nullif(btrim(coalesce(p_change_summary, '')), ''), 'Version ' || v_no))
  returning id into v_version;

  return jsonb_build_object('version_id', v_version, 'version_no', v_no);
end;
$$;

revoke execute on function public.add_message_template_version(uuid, text, text, text, text, text) from public, anon;
grant execute on function public.add_message_template_version(uuid, text, text, text, text, text) to authenticated;

-- ═══ ARCH-07: a member of staff, their salary and their contract ═════════════
-- Used by the staff import. "pay" in the answer says what happened to the salary on the row:
--   none          no salary was given
--   saved         salary and contract were saved with the staff record
--   skipped_role  the caller may register staff but not set salaries; the staff record is saved alone
-- Any failure while saving the salary or the contract undoes the staff record as well.
create function public.register_staff_with_pay(
  p_campus_id          uuid,
  p_full_name          text,
  p_gender             public.gender,
  p_cnic               text,
  p_dob                date,
  p_doj                date,
  p_mobile             text,
  p_role               public.app_role default null,
  p_contract_type      text            default 'permanent',
  p_department_id      uuid            default null,
  p_salary_paisa       bigint          default null,
  p_notice_period_days smallint        default null
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_result   jsonb;
  v_staff_id uuid;
  v_pay      text := 'none';
begin
  v_result := public.register_staff_member(
    p_campus_id        => p_campus_id,
    p_full_name        => p_full_name,
    p_gender           => p_gender,
    p_id_document_type => 'cnic',
    p_cnic             => p_cnic,
    p_contract_type    => p_contract_type,
    p_dob              => p_dob,
    p_doj              => p_doj,
    p_mobile           => p_mobile,
    p_role             => p_role,
    p_department_id    => p_department_id
  );
  v_staff_id := (v_result ->> 'staff_id')::uuid;

  if p_salary_paisa is not null then
    if p_salary_paisa <= 0 then
      raise exception 'SALARY_INVALID' using errcode = '22023';
    end if;
    if (select app.auth_role()) in ('super_admin', 'owner', 'hr_manager') then
      insert into public.employee_salary_structure (tenant_id, campus_id, staff_id, validity, basic_paisa, created_by)
      values ((select app.auth_tenant_id()), p_campus_id, v_staff_id, daterange(p_doj, null, '[)'), p_salary_paisa, (select auth.uid()));

      perform public.create_staff_contract(
        p_staff_id           => v_staff_id,
        p_contract_type      => (case when p_contract_type = 'contractual' then 'contract' else p_contract_type end)::public.contract_type,
        p_start_date         => p_doj,
        p_notice_period_days => p_notice_period_days,
        p_gross_salary       => p_salary_paisa / 100.0
      );
      v_pay := 'saved';
    else
      v_pay := 'skipped_role';
    end if;
  end if;

  return v_result || jsonb_build_object('pay', v_pay);
end;
$$;

revoke execute on function public.register_staff_with_pay(uuid, text, public.gender, text, date, date, text, public.app_role, text, uuid, bigint, smallint) from public, anon;
grant execute on function public.register_staff_with_pay(uuid, text, public.gender, text, date, date, text, public.app_role, text, uuid, bigint, smallint) to authenticated;

-- ═══ PERF-05: strength report, counted in the database ═══════════════════════
create function public.student_strength_report()
returns table (class_name text, ordinal int, section_name text, boys int, girls int)
language sql
stable
set search_path = ''
as $$
  select coalesce(cl.name_en, ''), coalesce(cl.ordinal, 0)::int, coalesce(sec.name, ''),
         (count(*) filter (where s.gender = 'male'))::int,
         (count(*) filter (where s.gender is distinct from 'male'))::int
    from public.enrolment e
    join public.student s on s.id = e.student_id
    left join public.class_section sec on sec.id = e.section_id
    left join public.class_level cl on cl.id = e.class_level_id
   where e.status = 'active' and e.deleted_at is null and public.is_current(e)
     and s.status = 'active' and s.deleted_at is null
   group by coalesce(cl.name_en, ''), coalesce(cl.ordinal, 0), coalesce(sec.name, '')
   order by 2, 3;
$$;

revoke execute on function public.student_strength_report() from public, anon;
grant execute on function public.student_strength_report() to authenticated;

-- ═══ PERF-05: likely duplicate students, paired in the database ══════════════
-- Same name, father's name and date of birth. The record with the lowest GR number of each group is
-- offered as the one to keep.
create function public.likely_duplicate_students(p_limit int default 50)
returns table (keep_gr text, keep_name text, keep_father text, keep_dob date,
               dup_gr text, dup_name text, dup_father text, dup_dob date)
language sql
stable
set search_path = ''
as $$
  with s as (
    select st.gr_number, st.name_en, st.father_name_en, st.dob,
           lower(btrim(st.name_en)) as k_name, lower(btrim(coalesce(st.father_name_en, ''))) as k_father,
           row_number() over (
             partition by lower(btrim(st.name_en)), lower(btrim(coalesce(st.father_name_en, ''))), st.dob
             order by regexp_replace(st.gr_number, '\d', '', 'g'),
                      nullif(left(regexp_replace(st.gr_number, '\D', '', 'g'), 30), '')::numeric nulls first,
                      st.gr_number
           ) as rn
      from public.student st
     where st.deleted_at is null and coalesce(st.gr_number, '') <> ''
  )
  select k.gr_number, k.name_en, k.father_name_en, k.dob, d.gr_number, d.name_en, d.father_name_en, d.dob
    from s d
    join s k on k.k_name = d.k_name and k.k_father = d.k_father and k.dob = d.dob and k.rn = 1
   where d.rn > 1
   order by k.k_name, k.k_father, k.dob, d.rn
   limit greatest(1, least(coalesce(p_limit, 50), 500));
$$;

revoke execute on function public.likely_duplicate_students(int) from public, anon;
grant execute on function public.likely_duplicate_students(int) to authenticated;

-- ═══ PERF-05: report builder, every dataset with its columns ═════════════════
create function public.fn_report_builder_catalog()
returns table (dataset_key text, display_name text, columns jsonb)
language sql
stable
set search_path = ''
as $$
  select d.dataset_key, d.display_name,
         coalesce((select jsonb_agg(jsonb_build_object('key', c.key, 'label', c.label, 'type', c.type) order by c.ord)
                     from public.fn_report_columns(d.dataset_key) with ordinality as c(key, label, type, ord)), '[]'::jsonb)
    from public.fn_report_datasets() d;
$$;

revoke execute on function public.fn_report_builder_catalog() from public, anon;
grant execute on function public.fn_report_builder_catalog() to authenticated;

-- ═══ PERF-05: a parent opening the circulars page marks all of them read at once ═
create function public.mark_circulars_read(p_circular_ids uuid[])
returns int
language plpgsql
set search_path = ''
as $$
declare
  v_id   uuid;
  v_done int := 0;
begin
  if coalesce(cardinality(p_circular_ids), 0) > 200 then
    raise exception 'TOO_MANY: at most 200 circulars at a time' using errcode = '22023';
  end if;
  foreach v_id in array coalesce(p_circular_ids, '{}'::uuid[]) loop
    begin
      perform public.mark_circular_read(v_id);
      v_done := v_done + 1;
    exception
      -- Not a guardian, or a circular this guardian is not sent: nothing to record for that one.
      when no_data_found or insufficient_privilege then null;
    end;
  end loop;
  return v_done;
end;
$$;

revoke execute on function public.mark_circulars_read(uuid[]) from public, anon;
grant execute on function public.mark_circulars_read(uuid[]) to authenticated;

-- ═══ PERF-05: the same question for many rows in one call ════════════════════
create function public.billable_mess_days_many(p_student_ids uuid[], p_month date)
returns table (student_id uuid, days int)
language sql
stable
set search_path = ''
as $$
  select s.id, public.billable_mess_days(s.id, p_month)
    from (select distinct unnest(coalesce(p_student_ids, '{}'::uuid[])) as id) s;
$$;

revoke execute on function public.billable_mess_days_many(uuid[], date) from public, anon;
grant execute on function public.billable_mess_days_many(uuid[], date) to authenticated;

create function public.custom_role_holder_counts(p_role_ids uuid[])
returns table (role_id uuid, holders int)
language sql
stable
set search_path = ''
as $$
  select r.id, public.custom_role_holder_count(r.id)
    from (select distinct unnest(coalesce(p_role_ids, '{}'::uuid[])) as id) r;
$$;

revoke execute on function public.custom_role_holder_counts(uuid[]) from public, anon;
grant execute on function public.custom_role_holder_counts(uuid[]) to authenticated;

-- Challans for one print run. A challan the caller may not see is left out, as it was when each was
-- asked for on its own.
create function public.portal_challan_payloads(p_challan_ids uuid[])
returns table (challan_id uuid, payload jsonb)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if coalesce(cardinality(p_challan_ids), 0) > 1000 then
    raise exception 'TOO_MANY: at most 1000 challans at a time' using errcode = '22023';
  end if;
  foreach v_id in array coalesce(p_challan_ids, '{}'::uuid[]) loop
    begin
      challan_id := v_id;
      payload := public.portal_challan_payload(v_id);
      return next;
    exception
      when no_data_found then null;
    end;
  end loop;
end;
$$;

revoke execute on function public.portal_challan_payloads(uuid[]) from public, anon;
grant execute on function public.portal_challan_payloads(uuid[]) to authenticated;

-- Which of these sign-in accounts the caller may manage, and what kind each is. An account outside
-- the caller's reach is left out, so the caller can compare what came back with what was asked.
create function public.user_accounts_in_scope(p_user_ids uuid[])
returns table (user_id uuid, kind text)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if coalesce(cardinality(p_user_ids), 0) > 1000 then
    raise exception 'TOO_MANY: at most 1000 accounts at a time' using errcode = '22023';
  end if;
  foreach v_id in array coalesce(p_user_ids, '{}'::uuid[]) loop
    begin
      user_id := v_id;
      kind := public.user_account_kind(v_id);
      return next;
    exception
      when insufficient_privilege then null;
    end;
  end loop;
end;
$$;

revoke execute on function public.user_accounts_in_scope(uuid[]) from public, anon;
grant execute on function public.user_accounts_in_scope(uuid[]) to authenticated;
