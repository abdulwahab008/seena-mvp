-- Registering staff with an email links only this school's own unlinked staff login; anyone else is invited.
begin;
select plan(5);

select public.provision_tenant('test-reg-email-a', 'Reg Email A', 'owner@regemail-a.test');
select public.provision_tenant('test-reg-email-b', 'Reg Email B', 'owner@regemail-b.test');
select id as tenant_a from public.tenant where slug = 'test-reg-email-a' \gset
select id as tenant_b from public.tenant where slug = 'test-reg-email-b' \gset
select id as campus_a from public.campus where tenant_id = :'tenant_a' \gset

select gen_random_uuid() as owner_id \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role)
values (:'owner_id', 'owner@regemail-a.test', 'x', now(), 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values (:'owner_id', :'tenant_a', 'owner', 'Owner');

-- Someone at the other school, and a teacher login at this school with no staff record.
select gen_random_uuid() as other_id \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role)
values (:'other_id', 'elsewhere@regemail.test', 'x', now(), 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values (:'other_id', :'tenant_b', 'principal', 'Other School');
select gen_random_uuid() as own_id \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role)
values (:'own_id', 'ownteacher@regemail.test', 'x', now(), 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values (:'own_id', :'tenant_a', 'class_teacher', 'Own Teacher');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_a', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_a'), 'sub', :'owner_id')::text, true);
select public.register_staff_member(p_campus_id => :'campus_a'::uuid, p_full_name => 'Taken Elsewhere', p_gender => 'male', p_cnic => '35202-1111111-1', p_role => 'subject_teacher', p_email => 'Elsewhere@RegEmail.test') as r1 \gset
select public.register_staff_member(p_campus_id => :'campus_a'::uuid, p_full_name => 'Own Teacher', p_gender => 'female', p_cnic => '35202-2222222-2', p_role => 'subject_teacher', p_email => 'ownteacher@regemail.test') as r2 \gset
reset role;

select is((select user_id from public.staff where id = (:'r1'::jsonb ->> 'staff_id')::uuid), null, 'another school''s account is not linked');
select is((select staff_id from public.tenant_invitation where id = (:'r1'::jsonb ->> 'invitation_id')::uuid), (:'r1'::jsonb ->> 'staff_id')::uuid, 'they are invited instead, tied to the record');
select is((select user_id from public.staff where id = (:'r2'::jsonb ->> 'staff_id')::uuid), :'own_id'::uuid, 'this school''s own unlinked login is linked');
select is((select login_role::text from public.staff where id = (:'r2'::jsonb ->> 'staff_id')::uuid), 'class_teacher', 'with the role that login has');
select is(:'r2'::jsonb ->> 'invitation_id', null, 'and no invitation is sent');

select * from finish();
rollback;
