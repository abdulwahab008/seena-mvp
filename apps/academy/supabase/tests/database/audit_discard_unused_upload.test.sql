-- Audit step 3.35 (ARCH-07 / REL-04): a file uploaded for a record that was never saved can be
-- handed back by the person who uploaded it, and by nobody else, and never when it is in use.
begin;
select plan(19);

select public.provision_tenant('test-discard-a', 'Discard A', 'owner@discarda.test');
select public.provision_tenant('test-discard-b', 'Discard B', 'owner@discardb.test');
select id as ta from public.tenant where slug = 'test-discard-a' \gset
select id as tb from public.tenant where slug = 'test-discard-b' \gset
select id as ca from public.campus where tenant_id = :'ta' \gset
select public.seed_default_segments(:'ta'::uuid);
select id as segment_a from public.message_segment where tenant_id = :'ta' limit 1 \gset

select gen_random_uuid() as owner_a \gset
select gen_random_uuid() as clerk_a \gset
select gen_random_uuid() as owner_b \gset
insert into auth.users (id, email, aud, role, encrypted_password) values
  (:'owner_a', 'o@discarda.test', 'authenticated', 'authenticated', 'x'),
  (:'clerk_a', 'c@discarda.test', 'authenticated', 'authenticated', 'x'),
  (:'owner_b', 'o@discardb.test', 'authenticated', 'authenticated', 'x');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_a', :'ta', 'owner', 'Owner A'), (:'clerk_a', :'ta', 'principal', 'Principal A'),
  (:'owner_b', :'tb', 'owner', 'Owner B');
insert into public.user_campus (user_id, campus_id, tenant_id) values (:'clerk_a', :'ca', :'ta') on conflict do nothing;

-- Files as storage records them: the bucket, the path, and who uploaded.
select :'ta' || '/' || :'ca' || '/visit-1.jpg' as photo \gset
select :'ta' || '/abc-notice.pdf' as attached \gset
select :'ta' || '/def-draft.pdf' as loose \gset
select :'tb' || '/x/other-school.jpg' as foreign_path \gset
select :'ta' || '/x/in-private-bucket.pdf' as elsewhere \gset
insert into storage.objects (bucket_id, name, owner_id) values
  ('hostel-visitor-photos', :'photo', :'owner_a'),
  ('circulars', :'attached', :'owner_a'),
  ('circulars', :'loose', :'owner_a'),
  ('hostel-visitor-photos', :'foreign_path', :'owner_a'),
  ('staff-docs', :'elsewhere', :'owner_a');

create temporary table _ids (k text primary key, v text) on commit drop;
insert into _ids values ('photo', :'photo'), ('attached', :'attached'), ('loose', :'loose'),
  ('foreign', :'foreign_path'), ('elsewhere', :'elsewhere');
grant select on _ids to authenticated, anon;
create function pg_temp.queued(p_bucket text, p_path text) returns int language sql security definer as
  $$ select count(*)::int from public.storage_delete_queue where bucket = p_bucket and path = p_path and done_at is null $$;

-- ═══ shape ═════════════════════════════════════════════════════════
select ok(not has_function_privilege('anon', 'public.discard_unused_upload(text, text)', 'execute'),
  'a visitor who is not signed in cannot call it');
select ok(has_function_privilege('authenticated', 'public.discard_unused_upload(text, text)', 'execute'),
  'a signed-in person can');

-- ═══ the uploader hands back their own unused file ══════════════════
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'owner_a', 'tenant_id', :'ta', 'app_role', 'owner', 'campus_ids', json_build_array(:'ca'))::text, true);
select is(public.discard_unused_upload('hostel-visitor-photos', (select v from _ids where k = 'photo')), true,
  'the uploader hands back a photograph no visit refers to');
select is(pg_temp.queued('hostel-visitor-photos', (select v from _ids where k = 'photo')), 1, 'and it is queued for deletion once');
select is(public.discard_unused_upload('hostel-visitor-photos', (select v from _ids where k = 'photo')), true, 'asking twice is harmless');
select is(pg_temp.queued('hostel-visitor-photos', (select v from _ids where k = 'photo')), 1, 'and queues nothing more');

-- ═══ a file in use is never touched ════════════════════════════════
select public.create_circular('Notice', 'Body', null, null, null, null, 'draft',
  jsonb_build_array(jsonb_build_object('storage_path', (select v from _ids where k = 'attached'),
    'file_name', 'notice.pdf', 'mime_type', 'application/pdf', 'size_bytes', 1200)),
  array[]::uuid[]) as circular_id \gset
select is(public.discard_unused_upload('circulars', (select v from _ids where k = 'attached')), false,
  'a file a saved circular uses is refused, even to its uploader');
select is(pg_temp.queued('circulars', (select v from _ids where k = 'attached')), 0, 'and is not queued');
select is(public.discard_unused_upload('circulars', (select v from _ids where k = 'loose')), true,
  'while a file taken off the form before saving is handed back');

-- ═══ nobody else can hand it back ══════════════════════════════════
select set_config('request.jwt.claims', json_build_object('sub', :'clerk_a', 'tenant_id', :'ta', 'app_role', 'principal', 'campus_ids', json_build_array(:'ca'))::text, true);
select is(public.discard_unused_upload('circulars', (select v from _ids where k = 'attached')), false,
  'a colleague in the same school cannot hand back a file they did not upload');
select set_config('request.jwt.claims', json_build_object('sub', :'owner_b', 'tenant_id', :'tb', 'app_role', 'owner', 'campus_ids', json_build_array())::text, true);
select is(public.discard_unused_upload('hostel-visitor-photos', (select v from _ids where k = 'photo')), false,
  'another school''s owner cannot hand back this school''s file');
select is(public.discard_unused_upload('hostel-visitor-photos', 'no/such/file.jpg'), false,
  'a path that does not exist gives the same answer, so names cannot be probed');

-- ═══ only inside the caller's own school folder, only in the five buckets ═══
select set_config('request.jwt.claims', json_build_object('sub', :'owner_a', 'tenant_id', :'ta', 'app_role', 'owner', 'campus_ids', json_build_array(:'ca'))::text, true);
select is(public.discard_unused_upload('hostel-visitor-photos', (select v from _ids where k = 'foreign')), false,
  'a file in another school''s folder is refused even when the caller uploaded it');
select is(pg_temp.queued('hostel-visitor-photos', (select v from _ids where k = 'foreign')), 0, 'and is not queued');
select throws_ok(format($$ select public.discard_unused_upload('staff-docs', %L) $$, (select v from _ids where k = 'elsewhere')),
  '22023', 'BUCKET_NOT_SUPPORTED', 'a bucket whose files are not uploaded ahead of their record is refused');
select throws_ok($$ select public.discard_unused_upload(null, 'x') $$, '22023', 'BUCKET_NOT_SUPPORTED', 'so is a missing bucket');
select throws_ok($$ insert into public.storage_delete_queue (bucket, path) values ('staff-docs', 'x') $$, '42501', null,
  'and the queue itself cannot be written to directly');

-- ═══ not signed in ═════════════════════════════════════════════════
reset role;
set local role anon;
select set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
select throws_ok(format($$ select public.discard_unused_upload('circulars', %L) $$, (select v from _ids where k = 'loose')),
  '42501', null, 'a visitor who is not signed in is refused');
reset role;

select is((select count(*)::int from public.storage_delete_queue where done_at is null
            and path in (select v from _ids)), 2,
  'in all, exactly the two unused files of their own uploader were queued');

select * from finish();
rollback;
