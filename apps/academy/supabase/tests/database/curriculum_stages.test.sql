-- A school's own stages: names, classes, subjects with elective groups, and who may change them.
begin;
select plan(8);

select public.provision_tenant('test-stages', 'Stages Co', 'owner@stages.test') as tenant_id \gset
select id as c9 from public.class_level where tenant_id = :'tenant_id' and code = '9' \gset
select gen_random_uuid() as owner_uid \gset
select gen_random_uuid() as teacher_uid \gset
insert into auth.users (id, email, encrypted_password, aud, role) values
  (:'owner_uid', 'o@stages.test', 'x', 'authenticated', 'authenticated'), (:'teacher_uid', 't@stages.test', 'x', 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_uid', :'tenant_id', 'owner', 'Owner'), (:'teacher_uid', :'tenant_id', 'subject_teacher', 'Teacher');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'sub', :'owner_uid')::text, true);
select public.create_subject('BIO', 'Biology', 'حیاتیات') as bio \gset
select public.create_subject('CMP', 'Computer', 'کمپیوٹر') as comp \gset
select public.save_curriculum_stage('Secondary') as stage \gset
select throws_ok(format('select public.save_curriculum_stage(%L)', ' secondary '), 'STAGE_NAME_TAKEN', 'stage names are unique, ignoring case and spaces');
select public.save_curriculum_stage('Matric', :'stage'::uuid);
select is((select name from public.curriculum_stage where id = :'stage'), 'Matric', 'a stage can be renamed');
select public.set_class_level_stage(:'c9'::uuid, :'stage'::uuid);
select is((select curriculum_stage_id from public.class_level where id = :'c9'), :'stage'::uuid, 'a class joins a stage');

select public.set_curriculum_stage_subjects(:'stage'::uuid, jsonb_build_array(
  jsonb_build_object('subject_id', :'bio', 'weekly_periods', 3, 'elective_bucket', 1),
  jsonb_build_object('subject_id', :'comp', 'weekly_periods', 2, 'elective_bucket', 1)));
select is((select count(*)::int from public.curriculum_stage_subject where stage_id = :'stage' and elective_bucket = 1), 2, 'subjects keep their elective group');
select throws_ok(format('select public.set_curriculum_stage_subjects(%L, %L)', :'stage', jsonb_build_array(jsonb_build_object('subject_id', :'bio', 'weekly_periods', 13))),
  'PERIODS_INVALID', 'more than 12 periods is refused');

select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'subject_teacher', 'sub', :'teacher_uid')::text, true);
select throws_ok(format('select public.delete_curriculum_stage(%L)', :'stage'), 'FORBIDDEN', 'a teacher cannot change stages');

select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_id', 'app_role', 'owner', 'sub', :'owner_uid')::text, true);
select public.delete_curriculum_stage(:'stage'::uuid);
select is((select curriculum_stage_id from public.class_level where id = :'c9'), null, 'deleting a stage leaves its class without one');
select is((select count(*)::int from public.curriculum_stage_subject where stage_id = :'stage'), 0, 'and removes its subject list');

select * from finish();
rollback;
