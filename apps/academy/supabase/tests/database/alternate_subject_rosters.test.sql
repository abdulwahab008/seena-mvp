-- Islamiyat is for Muslim students and those with no religion recorded; Ethics, its alternate, for
-- students recorded with another religion. Other subjects are for everyone.
begin;
select plan(7);

select public.provision_tenant('test-alt-rosters', 'Alt Roster Co', 'owner@altroster.test') as tenant_id \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as acct_uid \gset
insert into auth.users (id, email, encrypted_password, aud, role) values
  (:'owner_uid', 'o@altroster.test', 'x', 'authenticated', 'authenticated'), (:'acct_uid', 'a@altroster.test', 'x', 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Owner'), (:'acct_uid', :'tenant_id', 'accountant', 'Accounts');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'owner_uid')::text, true);
select public.create_subject('ISL', 'Islamiyat', 'اسلامیات') as isl \gset
select public.create_subject('ETH', 'Ethics', 'اخلاقیات', p_alternate_of_subject_id => :'isl'::uuid) as eth \gset
select public.create_subject('ENG', 'English', 'انگریزی') as eng \gset
select public.create_student(:'campus_id'::uuid, 'Ali', '2015-01-01'::date, 'male') as ali \gset
select public.create_student(:'campus_id'::uuid, 'Maria', '2015-01-01'::date, 'female') as maria \gset
select public.set_student_religion(:'maria'::uuid, 'Christianity');

select ok(app.fn_takes_subject(:'ali'::uuid, :'isl'::uuid), 'a student with no religion recorded takes Islamiyat');
select ok(not app.fn_takes_subject(:'ali'::uuid, :'eth'::uuid), 'not Ethics');
select ok(app.fn_takes_subject(:'maria'::uuid, :'eth'::uuid), 'a Christian student takes Ethics');
select ok(not app.fn_takes_subject(:'maria'::uuid, :'isl'::uuid), 'not Islamiyat');
select ok(app.fn_takes_subject(:'maria'::uuid, :'eng'::uuid), 'and every other subject as usual');

select public.set_student_religion(:'maria'::uuid, 'Islam');
select ok(app.fn_takes_subject(:'maria'::uuid, :'isl'::uuid), 'recording Islam moves her to Islamiyat');

select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'accountant', 'campus_ids', json_build_array(:'campus_id'), 'sub', :'acct_uid')::text, true);
select throws_ok(format('select public.set_student_religion(%L, %L)', :'ali', 'Hinduism'), '42501', 'FORBIDDEN', 'an accountant cannot change it');

select * from finish();
rollback;
