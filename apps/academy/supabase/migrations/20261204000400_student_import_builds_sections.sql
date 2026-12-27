-- A school moving in hands over a student list that says "Class 5, Section B". The import used to refuse
-- such a row until Section B was made by hand; now the dry run marks it (normalised.new_section) and the
-- commit makes the missing sections first, then imports as before. The dry run also checks the file
-- against the students already in the school, so the commit does not stop on a GR number in use.

alter function public.commit_import_batch(uuid) rename to commit_import_batch_base;
revoke execute on function public.commit_import_batch_base(uuid) from public, anon, authenticated;

create function public.commit_import_batch(p_batch_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch public.import_batch%rowtype;
  v_new   record;
  v_id    uuid;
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
$$;
revoke execute on function public.commit_import_batch(uuid) from public, anon;
grant execute on function public.commit_import_batch(uuid) to authenticated;

-- Which GR numbers and B-Forms in a file already belong to students of this school, and which
-- name + father + date of birth combinations are already enrolled. Only the matching values come back.
create or replace function public.student_import_conflicts(p_gr_numbers text[], p_bform_digits text[], p_people text[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'admissions_officer') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'gr_numbers', coalesce((select jsonb_agg(g) from unnest(coalesce(p_gr_numbers, '{}')) g
                             where exists (select 1 from public.student s where s.tenant_id = app.auth_tenant_id() and s.gr_number = g)), '[]'::jsonb),
    'bform_digits', coalesce((select jsonb_agg(b) from unnest(coalesce(p_bform_digits, '{}')) b
                               where exists (select 1 from public.student s where s.tenant_id = app.auth_tenant_id() and s.deleted_at is null and s.bform_digits = b)), '[]'::jsonb),
    -- p_people: lower(name)|lower(father name)|yyyy-mm-dd
    'people', coalesce((select jsonb_agg(p) from unnest(coalesce(p_people, '{}')) p
                         where exists (select 1 from public.student s
                                        where s.tenant_id = app.auth_tenant_id() and s.deleted_at is null
                                          and lower(trim(s.name_en)) || '|' || lower(trim(s.father_name_en)) || '|' || s.dob::text = p)), '[]'::jsonb)
  );
end;
$$;
revoke execute on function public.student_import_conflicts(text[], text[], text[]) from public, anon;
grant execute on function public.student_import_conflicts(text[], text[], text[]) to authenticated;
