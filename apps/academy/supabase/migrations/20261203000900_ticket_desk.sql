-- Support tickets: the front desk can log a complaint that came by phone or in person, and a ticket
-- can be handed to a named person.
--
-- create_support_ticket checked only that the caller was signed in, so anyone could open a ticket on
-- any school's campus, naming any student. Now a parent opens tickets only about their own child (on
-- the child's campus), a student only about themselves, and staff only on a campus they work at.

alter function public.create_support_ticket(uuid, public.ticket_category, text, text, uuid, int) rename to create_support_ticket_unchecked;
revoke execute on function public.create_support_ticket_unchecked(uuid, public.ticket_category, text, text, uuid, int) from public, anon, authenticated;

create function public.create_support_ticket(
  p_campus_id uuid, p_category public.ticket_category, p_subject text, p_description text, p_student_id uuid default null, p_sla_hours int default 48
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ok boolean;
begin
  if not exists (select 1 from public.campus where id = p_campus_id and tenant_id = app.auth_tenant_id()) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_student_id is not null
     and not exists (select 1 from public.student where id = p_student_id and campus_id = p_campus_id and tenant_id = app.auth_tenant_id()) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  v_ok := case app.auth_role()
            when 'parent' then p_student_id is not null and p_student_id = any (app.auth_guardian_student_ids())
            when 'student' then p_student_id is not null and p_student_id = public.my_student_id()
            when 'super_admin' then true
            when 'owner' then true
            else p_campus_id = any (app.auth_campus_ids())
          end;
  if not coalesce(v_ok, false) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return public.create_support_ticket_unchecked(p_campus_id, p_category, p_subject, p_description, p_student_id, p_sla_hours);
end;
$$;
revoke execute on function public.create_support_ticket(uuid, public.ticket_category, text, text, uuid, int) from public, anon;
grant execute on function public.create_support_ticket(uuid, public.ticket_category, text, text, uuid, int) to authenticated;

create or replace function public.assign_support_ticket(p_ticket_id uuid, p_assignee uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ticket record;
begin
  select id, tenant_id, campus_id, ticket_no, subject into v_ticket
    from public.support_ticket where id = p_ticket_id and tenant_id = app.auth_tenant_id();
  if not found
     or app.auth_role() in ('parent', 'student')
     or not (app.auth_role() in ('super_admin', 'owner') or v_ticket.campus_id = any (app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_assignee is not null and not exists (
    select 1 from public.app_user u
     where u.user_id = p_assignee and u.tenant_id = v_ticket.tenant_id and u.status = 'active' and u.app_role not in ('parent', 'student')
  ) then
    raise exception 'ASSIGNEE_NOT_STAFF' using errcode = '22023';
  end if;
  update public.support_ticket set assigned_to = p_assignee, updated_at = clock_timestamp() where id = p_ticket_id;
  if p_assignee is not null and p_assignee <> (select auth.uid()) then
    insert into public.user_notification (tenant_id, user_id, kind, title, body, link)
    values (v_ticket.tenant_id, p_assignee, 'ticket', 'Complaint ' || v_ticket.ticket_no || ' is assigned to you', v_ticket.subject, '/staff/tickets/' || v_ticket.id);
  end if;
end;
$$;
revoke execute on function public.assign_support_ticket(uuid, uuid) from public, anon;
grant execute on function public.assign_support_ticket(uuid, uuid) to authenticated;
