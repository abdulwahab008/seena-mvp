-- Remarks for parents: who may write, change and approve them.
--
-- submit_student_remark, edit_student_remark and moderate_student_remark checked only that the caller
-- was signed in, so a parent, any staff member or a user of another school could write, rewrite or
-- approve a remark about any student. The staff policies also let anyone on the campus write remark
-- rows and versions directly (bypassing approval) and switch principal approval off.
--
-- Now:
--   * writing: the owner, the campus principal or vice principal, or a teacher who teaches the student
--     (class teacher or subject teacher of the student's current section);
--   * changing: the remark's author while they still teach the student, or whoever may approve;
--   * approving and the approval setting: the owner or the campus principal;
--   * remarks and versions are read-only tables for staff; every write goes through the functions.

create or replace function app.fn_teaches_student(p_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.enrolment e
     where e.student_id = p_student_id
       and e.status = 'active'
       and (exists (select 1 from public.section_class_teacher c
                     where c.section_id = e.section_id and c.staff_id = (select auth.uid()) and c.validity @> app.fn_karachi_today())
            or exists (select 1 from public.section_subject_teacher t
                        where t.section_id = e.section_id and t.staff_id = (select auth.uid()) and t.validity @> app.fn_karachi_today())));
$$;
revoke execute on function app.fn_teaches_student(uuid) from public, anon;
grant execute on function app.fn_teaches_student(uuid) to authenticated;

create or replace function app.fn_can_write_student_remark(p_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.student s
     where s.id = p_student_id
       and s.tenant_id = app.auth_tenant_id()
       and case app.auth_role()
             when 'super_admin' then true
             when 'owner' then true
             when 'principal' then s.campus_id = any (app.auth_campus_ids())
             when 'vice_principal' then s.campus_id = any (app.auth_campus_ids())
             when 'head_of_department' then app.fn_teaches_student(s.id)
             when 'class_teacher' then app.fn_teaches_student(s.id)
             when 'subject_teacher' then app.fn_teaches_student(s.id)
             else false
           end);
$$;
revoke execute on function app.fn_can_write_student_remark(uuid) from public, anon;
grant execute on function app.fn_can_write_student_remark(uuid) to authenticated;

create or replace function app.fn_can_approve_remarks(p_tenant_id uuid, p_campus_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_tenant_id = app.auth_tenant_id()
     and (app.auth_role() in ('super_admin', 'owner')
          or (app.auth_role() = 'principal' and p_campus_id = any (app.auth_campus_ids())));
$$;
revoke execute on function app.fn_can_approve_remarks(uuid, uuid) from public, anon;
grant execute on function app.fn_can_approve_remarks(uuid, uuid) to authenticated;

-- The original bodies stay as they are, reachable only through the checked functions below.
alter function public.submit_student_remark(uuid, text, text) rename to submit_student_remark_unchecked;
alter function public.edit_student_remark(uuid, text, text) rename to edit_student_remark_unchecked;
alter function public.moderate_student_remark(uuid, text, text) rename to moderate_student_remark_unchecked;
revoke execute on function public.submit_student_remark_unchecked(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.edit_student_remark_unchecked(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.moderate_student_remark_unchecked(uuid, text, text) from public, anon, authenticated;

create function public.submit_student_remark(p_student_id uuid, p_body text, p_language text default 'en')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.fn_can_write_student_remark(p_student_id) then
    raise exception 'FORBIDDEN: you can only write remarks for students you teach' using errcode = '42501';
  end if;
  return public.submit_student_remark_unchecked(p_student_id, p_body, p_language);
end;
$$;
revoke execute on function public.submit_student_remark(uuid, text, text) from public, anon;
grant execute on function public.submit_student_remark(uuid, text, text) to authenticated;

create function public.edit_student_remark(p_remark_id uuid, p_body text, p_language text default 'en')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_remark record;
begin
  select tenant_id, campus_id, student_id, author_id into v_remark from public.student_remark where id = p_remark_id;
  if not found or v_remark.tenant_id is distinct from app.auth_tenant_id() then
    raise exception 'Remark not found: %', p_remark_id using errcode = 'P0002';
  end if;
  if not ((v_remark.author_id = (select auth.uid()) and app.fn_can_write_student_remark(v_remark.student_id))
          or app.fn_can_approve_remarks(v_remark.tenant_id, v_remark.campus_id)) then
    raise exception 'FORBIDDEN: only the remark''s author or the principal can change it' using errcode = '42501';
  end if;
  return public.edit_student_remark_unchecked(p_remark_id, p_body, p_language);
end;
$$;
revoke execute on function public.edit_student_remark(uuid, text, text) from public, anon;
grant execute on function public.edit_student_remark(uuid, text, text) to authenticated;

create function public.moderate_student_remark(p_version_id uuid, p_action text, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_remark record;
begin
  select r.tenant_id, r.campus_id into v_remark
    from public.student_remark_version v
    join public.student_remark r on r.id = v.remark_id
   where v.id = p_version_id;
  if not found or not app.fn_can_approve_remarks(v_remark.tenant_id, v_remark.campus_id) then
    raise exception 'FORBIDDEN: only the principal can approve or reject remarks' using errcode = '42501';
  end if;
  return public.moderate_student_remark_unchecked(p_version_id, p_action, p_reason);
end;
$$;
revoke execute on function public.moderate_student_remark(uuid, text, text) from public, anon;
grant execute on function public.moderate_student_remark(uuid, text, text) to authenticated;

create or replace function public.set_remark_approval(p_campus_id uuid, p_required boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id uuid;
begin
  select tenant_id into v_tenant_id from public.campus where id = p_campus_id;
  if v_tenant_id is null or not app.fn_can_approve_remarks(v_tenant_id, p_campus_id) then
    raise exception 'FORBIDDEN: only the owner or principal can change remark approval' using errcode = '42501';
  end if;
  insert into public.campus_portal_policy (campus_id, tenant_id, require_remark_approval)
  values (p_campus_id, v_tenant_id, p_required)
  on conflict (campus_id) do update set require_remark_approval = excluded.require_remark_approval, updated_at = clock_timestamp();
end;
$$;
revoke execute on function public.set_remark_approval(uuid, boolean) from public, anon;
grant execute on function public.set_remark_approval(uuid, boolean) to authenticated;

-- ── staff read remarks; nobody writes them except through the functions ─────────────────
drop policy if exists remark_staff_all on public.student_remark;
drop policy if exists remark_staff_read on public.student_remark;
create policy remark_staff_read on public.student_remark for select to authenticated
  using (
    tenant_id = app.auth_tenant_id()
    and app.auth_role() not in ('parent', 'student')
    and (app.auth_role() in ('super_admin', 'owner')
         or author_id = (select auth.uid())
         or (app.auth_role() in ('principal', 'vice_principal') and campus_id = any (app.auth_campus_ids()))
         or app.fn_teaches_student(student_id)));

drop policy if exists remark_version_staff_read on public.student_remark_version;
create policy remark_version_staff_read on public.student_remark_version for select to authenticated
  using (
    tenant_id = app.auth_tenant_id()
    and app.auth_role() not in ('parent', 'student')
    and exists (select 1 from public.student_remark r where r.id = student_remark_version.remark_id));

drop policy if exists remark_version_author_insert on public.student_remark_version;
drop policy if exists remark_version_principal_moderate on public.student_remark_version;

-- Everyone on the campus still reads the portal settings; only the owner and the campus principal
-- change them (remark approval here, the student-login class on the Users page).
drop policy if exists campus_portal_policy_staff on public.campus_portal_policy;
create policy campus_portal_policy_staff on public.campus_portal_policy for select to authenticated
  using (
    tenant_id = app.auth_tenant_id()
    and app.auth_role() not in ('parent', 'student')
    and (app.auth_role() in ('super_admin', 'owner') or campus_id = any (app.auth_campus_ids())));
drop policy if exists campus_portal_policy_leaders_write on public.campus_portal_policy;
create policy campus_portal_policy_leaders_write on public.campus_portal_policy for all to authenticated
  using (app.fn_can_approve_remarks(tenant_id, campus_id))
  with check (app.fn_can_approve_remarks(tenant_id, campus_id));
