-- Audit ARCH-01 (second part): everything the staff app's frame needs, in one call.
--
-- The frame is what surrounds every staff page: the menu, the header, the campus picker, the bell
-- and the approvals badge. To draw it the app asked eleven separate questions before each page:
-- who the person is, their campuses, the school's name and logo, the list of campuses, unread
-- notifications, the modules that are switched on, their staff record, their approvals inbox and
-- whether they are the warden of a hostel block. public.app_frame() answers all of them at once.
--
-- It runs with the caller's own rights (security invoker). Each table is read under the same row
-- rules as the separate reads were, so it can return nothing they did not; a support session that
-- has ended is refused by those rules exactly as before.
--
-- Three parts were allowed to fail without taking the page down, and still are: the modules, the
-- inbox and the warden check. A failure in one of them is reported under its own key
-- (features_error, inbox_error, hostel_warden_error) and everything else is returned.
--
-- A signed-in person with no staff account gets a short answer instead: whether they are a parent
-- or a student with a portal account, which is what the app needs to send them to the right place.

create or replace function public.app_frame()
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_uid            uuid := (select auth.uid());
  v_role           text;
  v_tenant         uuid;
  v_name           text;
  v_imp            jsonb;
  v_features       jsonb;
  v_features_error text;
  v_inbox          jsonb;
  v_inbox_error    text;
  v_warden         boolean;
  v_warden_error   text;
begin
  if v_uid is null then
    return jsonb_build_object('signed_in', false);
  end if;

  select u.app_role::text, u.tenant_id, u.full_name
    into v_role, v_tenant, v_name
    from public.app_user u
   where u.user_id = v_uid;

  if not found then
    return jsonb_build_object(
      'signed_in', true,
      'app_user', null,
      'student_account_status', (select a.status from public.student_portal_account a where a.user_id = v_uid limit 1),
      'is_guardian', exists (select 1 from public.guardian g where g.auth_user_id = v_uid));
  end if;

  begin
    v_features := public.resolved_features();
  exception when others then
    v_features := null;
    v_features_error := sqlerrm;
  end;

  begin
    select coalesce(jsonb_agg(jsonb_build_object('queue', q.queue, 'waiting', q.waiting, 'oldest_at', q.oldest_at)), '[]'::jsonb)
      into v_inbox
      from public.approvals_inbox() q;
  exception when others then
    v_inbox := null;
    v_inbox_error := sqlerrm;
  end;

  begin
    v_warden := public.am_i_hostel_warden();
  exception when others then
    v_warden := null;
    v_warden_error := sqlerrm;
  end;

  -- A support session carries the person being helped in the token; their name is for the banner.
  v_imp := (select auth.jwt()) -> 'imp';

  return jsonb_build_object(
    'signed_in', true,
    'app_user', jsonb_build_object('user_id', v_uid, 'app_role', v_role, 'tenant_id', v_tenant, 'full_name', v_name),
    'impersonated_name', case when jsonb_typeof(v_imp) = 'object' and coalesce(v_imp ->> 'sub', '') <> ''
                              then (select u.full_name from public.app_user u where u.user_id::text = v_imp ->> 'sub' limit 1) end,
    'active_campus_ids', coalesce((select jsonb_agg(uc.campus_id) from public.user_campus uc
                                    where uc.user_id = v_uid and uc.is_active), '[]'::jsonb),
    'tenant', (select jsonb_build_object('name', t.name, 'name_ur', t.name_ur, 'setup_finished_at', t.setup_finished_at)
                 from public.tenant t limit 1),
    'logo_path', (select b.storage_path from public.branding_asset b
                   where b.asset_type = 'logo' and b.is_current and b.campus_id is null limit 1),
    -- Active campuses in the order of their codes. name_order lets a screen list them by name in the
    -- database's own order; oldest marks the campus the app works on until the person picks one.
    'campuses', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name,
                                          'name_order', c.name_order, 'oldest', c.age_order = 1)
                       order by c.code)
        from (select c.id, c.code, c.name,
                     row_number() over (order by c.name, c.id) as name_order,
                     row_number() over (order by c.created_at, c.id) as age_order
                from public.campus c
               where c.status = 'active') c), '[]'::jsonb),
    'unread_notifications', (select count(*) from public.user_notification n where n.read_at is null),
    'features', v_features,
    'features_error', v_features_error,
    'staff_id', (select s.id from public.staff s where s.user_id = v_uid limit 1),
    'inbox', v_inbox,
    'inbox_error', v_inbox_error,
    'hostel_warden', v_warden,
    'hostel_warden_error', v_warden_error);
end;
$$;

revoke execute on function public.app_frame() from public, anon;
grant execute on function public.app_frame() to authenticated;

comment on function public.app_frame() is
  'Everything the staff app frame shows on every page, for the signed-in person, in one call. Runs with the caller''s rights.';
