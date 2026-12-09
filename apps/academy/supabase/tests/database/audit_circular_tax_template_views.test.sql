-- pgTAP tests for audit step 0.1 (ACADEMY_AUDIT.md: SEC-01, SEC-02, SEC-03, SEC-08, SEC-10, SEC-14).
--
-- Each test performs the attack the audit reproduced and expects it to be refused, then checks
-- that the school's own staff and parents can still do their ordinary work.
begin;
select plan(47);

-- ── fixtures, as the database owner ──────────────────────────────────────────
select public.provision_tenant('test-audit01-a', 'Audit One A', 'owner@audit01-a.test');
select public.provision_tenant('test-audit01-b', 'Audit One B', 'owner@audit01-b.test');
select id as tenant_a from public.tenant where slug = 'test-audit01-a' \gset
select id as tenant_b from public.tenant where slug = 'test-audit01-b' \gset
select id as campus_a from public.campus where tenant_id = :'tenant_a' limit 1 \gset
select id as campus_b from public.campus where tenant_id = :'tenant_b' limit 1 \gset

select public.seed_default_segments(:'tenant_a'::uuid);
select public.seed_default_segments(:'tenant_b'::uuid);
select id as segment_a from public.message_segment where tenant_id = :'tenant_a' limit 1 \gset
select id as segment_b from public.message_segment where tenant_id = :'tenant_b' limit 1 \gset

-- School A: an owner login, a parent with a child, and a second parent with no link to that child
select gen_random_uuid() as owner_a \gset
select gen_random_uuid() as owner_b \gset
select gen_random_uuid() as parent_a_user \gset
select gen_random_uuid() as parent_a2_user \gset
select gen_random_uuid() as guardian_a \gset
select gen_random_uuid() as guardian_a2 \gset
insert into auth.users (id, email, encrypted_password, email_confirmed_at, aud, role) values
  (:'owner_a', 'head@audit01-a.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'owner_b', 'head@audit01-b.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'parent_a_user', 'parent1@audit01-a.test', 'x', now(), 'authenticated', 'authenticated'),
  (:'parent_a2_user', 'parent2@audit01-a.test', 'x', now(), 'authenticated', 'authenticated');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values
  (:'owner_a', :'tenant_a', 'owner', 'Head A'),
  (:'owner_b', :'tenant_b', 'owner', 'Head B'),
  (:'parent_a_user', :'tenant_a', 'parent', 'Parent One'),
  (:'parent_a2_user', :'tenant_a', 'parent', 'Parent Two');
insert into public.guardian (id, tenant_id, auth_user_id, name_en, phone_e164) values
  (:'guardian_a', :'tenant_a', :'parent_a_user', 'Parent One', '+923005550001'),
  (:'guardian_a2', :'tenant_a', :'parent_a2_user', 'Parent Two', '+923005550002');

select set_config('request.jwt.claims', json_build_object('tenant_id', :'tenant_a', 'app_role', 'owner',
  'campus_ids', json_build_array(:'campus_a'), 'sub', :'owner_a')::text, true);
select public.create_student(:'campus_a'::uuid, 'Child One', '2012-01-01'::date, 'male') as student_a \gset
select set_config('request.jwt.claims', '', true);
insert into public.student_guardian (tenant_id, student_id, guardian_id, relationship, is_primary, receives_billing)
values (:'tenant_a', :'student_a', :'guardian_a', 'father', true, true);

-- A broadcast circular (still a draft) with one attachment, and a targeted one with one audience row
insert into public.circular (tenant_id, campus_id, title, body_en) values (:'tenant_a', :'campus_a', 'Fee notice', 'Body') returning id as circ_a \gset
insert into public.circular (tenant_id, campus_id, title, body_en) values (:'tenant_a', :'campus_a', 'Trip notice', 'Body') returning id as circ_a2 \gset
insert into public.circular (tenant_id, campus_id, title, body_en) values (:'tenant_b', :'campus_b', 'B notice', 'Body') returning id as circ_b \gset
insert into public.circular_attachment (circular_id, storage_path, file_name, mime_type, size_bytes)
values (:'circ_a', 'circulars/a/notice.pdf', 'notice.pdf', 'application/pdf', 1000);
insert into public.circular_audience (circular_id, segment_id) values (:'circ_a2', :'segment_a');

-- A draft message template in school A
insert into public.message_template (tenant_id, name, audience_entity, category)
values (:'tenant_a', 'Audit template', 'student', 'general') returning id as template_a \gset
insert into public.message_template_version (template_id, version_no, body_en)
values (:'template_a', 1, 'Dear parent, {{student_name}} was absent today.') returning id as version_a \gset

-- One cost row in school A
insert into public.message (tenant_id, campus_id, body, status, recipient_phone, channel)
values (:'tenant_a', :'campus_a', 'Cost row', 'queued', '03005550001', 'sms') returning id as msg_a \gset
insert into public.message_cost_ledger (tenant_id, campus_id, message_id, channel, units, cost_paisa)
values (:'tenant_a', :'campus_a', :'msg_a', 'sms', 1, 250);

select rate_pct as slab_rate_before from public.tax_slab order by sort_order limit 1 \gset
select count(*) as slab_count_before from public.tax_slab \gset

-- ── grants: nothing here is open to a signed-out caller ──────────────────────
select ok(not has_function_privilege('anon', 'public.get_circular_targeted_guardians(uuid)'::regprocedure, 'execute'), 'SEC-01: the audience function cannot be run signed out');
select ok(not has_function_privilege('anon', 'public.mark_circular_read(uuid, uuid)'::regprocedure, 'execute'), 'SEC-10: a read receipt cannot be written signed out');
select ok(not has_function_privilege('anon', 'public.publish_template_version(uuid)'::regprocedure, 'execute'), 'SEC-08: a template cannot be published signed out');
select is(
  (select array_agg(c.relname::text order by c.relname)
     from pg_class c
    where c.relnamespace = 'public'::regnamespace
      and c.relname in ('comm_cost_ledger', 'v_campaign_cost', 'v_campaign_delivery_stats', 'v_monthly_comm_spend')
      and (has_table_privilege('anon', c.oid, 'select') or not coalesce(c.reloptions::text, '') like '%security_invoker=true%')),
  null,
  'SEC-14: the four messaging report views run with the reader''s rights and are closed to signed-out callers'
);
select ok(
  not has_table_privilege('authenticated', 'public.tax_slab', 'insert')
  and not has_table_privilege('authenticated', 'public.tax_slab', 'update')
  and not has_table_privilege('authenticated', 'public.tax_slab', 'delete')
  and not has_table_privilege('authenticated', 'public.tax_slab_version', 'insert')
  and not has_table_privilege('authenticated', 'public.tax_slab_version', 'update')
  and not has_table_privilege('authenticated', 'public.tax_slab_version', 'delete'),
  'SEC-03: no signed-in user holds a write grant on the tax slab tables'
);

-- ── the owner of school B attacks school A ───────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'owner_b', 'tenant_id', :'tenant_b',
  'app_role', 'owner', 'campus_ids', json_build_array(:'campus_b'))::text, true);

select throws_ok(format($$ select * from public.get_circular_targeted_guardians(%L) $$, :'circ_a'), '42501', 'FORBIDDEN', 'SEC-01: another school''s owner cannot list a circular''s parents and phone numbers');
select is((select count(*)::int from public.circular_audience where circular_id = :'circ_a2'), 0, 'SEC-02: nor read its audience rows');
select is((select count(*)::int from public.circular_attachment where circular_id = :'circ_a'), 0, 'SEC-02: nor its attachments');
delete from public.circular_audience where circular_id = :'circ_a2';
delete from public.circular_attachment where circular_id = :'circ_a';
select throws_ok(format($$ insert into public.circular_audience (circular_id, segment_id) values (%L, %L) $$, :'circ_a', :'segment_b'), '42501', null, 'SEC-02: nor add an audience row to it');
select throws_ok(format($$ insert into public.circular_attachment (circular_id, storage_path, file_name, mime_type, size_bytes) values (%L, 'x/y.pdf', 'y.pdf', 'application/pdf', 10) $$, :'circ_a'), '42501', null, 'SEC-02: nor attach a file to it');
select throws_ok(format($$ select public.mark_circular_read(%L, %L) $$, :'circ_a', :'guardian_a'), '42501', 'FORBIDDEN', 'SEC-10: nor forge a read receipt for one of its parents');
select throws_ok(format($$ select public.publish_template_version(%L) $$, :'version_a'), '42501', 'FORBIDDEN', 'SEC-08: nor publish its draft template');
select throws_ok(format($$ select public.render_template(%L, '{"student_name":"X"}'::jsonb) $$, :'version_a'), '42501', 'FORBIDDEN', 'SEC-08: nor render its template text');
select throws_ok(format($$ select * from public.validate_template_tokens(%L) $$, :'version_a'), '42501', 'FORBIDDEN', 'SEC-08: nor inspect its tokens');
select is((select count(*)::int from public.comm_cost_ledger where tenant_id = :'tenant_a'), 0, 'SEC-14: nor read its messaging cost rows');
select is((select count(*)::int from public.v_monthly_comm_spend where tenant_id = :'tenant_a'), 0, 'SEC-14: nor its monthly spend');
select is((select count(*)::int from public.v_campaign_delivery_stats where tenant_id = :'tenant_a'), 0, 'SEC-14: nor its delivery statistics');
select throws_ok($$ update public.tax_slab set rate_pct = 99 $$, '42501', null, 'SEC-03: a school owner cannot rewrite the income-tax slabs');
select throws_ok($$ delete from public.tax_slab $$, '42501', null, 'SEC-03: nor delete them');
select throws_ok($$ insert into public.tax_slab_version (tax_year, effective_from) values ('2099-2100', '2099-07-01') $$, '42501', null, 'SEC-03: nor publish a tax year');
select cmp_ok((select count(*)::int from public.tax_slab), '>', 0, 'SEC-03: the slabs stay readable, Payroll needs them');
reset role;

select is((select count(*)::int from public.circular_audience where circular_id = :'circ_a2'), 1, 'SEC-02: school A''s audience row survived the delete');
select is((select count(*)::int from public.circular_attachment where circular_id = :'circ_a'), 1, 'SEC-02: and so did its attachment');
select is((select count(*)::int from public.circular_read_receipt where circular_id = :'circ_a'), 0, 'SEC-10: no forged receipt was written');
select is((select is_published from public.message_template_version where id = :'version_a'), false, 'SEC-08: the template is still a draft');
select is((select rate_pct from public.tax_slab order by sort_order limit 1), :'slab_rate_before'::numeric, 'SEC-03: the first slab still has its rate');
select is((select count(*) from public.tax_slab), :'slab_count_before'::bigint, 'SEC-03: and no slab was removed');

-- ── a signed-in user with no school at all ───────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', gen_random_uuid())::text, true);
select is((select count(*)::int from public.circular_audience), 0, 'SEC-02: a signed-in stranger reads no audience rows');
select throws_ok(format($$ select * from public.get_circular_targeted_guardians(%L) $$, :'circ_a'), '42501', 'FORBIDDEN', 'SEC-01: and cannot list any circular''s parents');
select throws_ok(format($$ select public.publish_template_version(%L) $$, :'version_a'), '42501', 'FORBIDDEN', 'SEC-08: and cannot publish a template');
reset role;

-- ── staff of school A who should not reach it ────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', gen_random_uuid(), 'tenant_id', :'tenant_a',
  'app_role', 'principal', 'campus_ids', json_build_array(gen_random_uuid()))::text, true);
select throws_ok(format($$ select * from public.get_circular_targeted_guardians(%L) $$, :'circ_a'), '42501', 'FORBIDDEN', 'SEC-01: a principal of another campus cannot list this campus''s circular audience');
select is((select count(*)::int from public.circular_audience where circular_id = :'circ_a2'), 0, 'SEC-02: nor read its audience rows');

select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', gen_random_uuid(), 'tenant_id', :'tenant_a',
  'app_role', 'receptionist', 'campus_ids', json_build_array(:'campus_a'))::text, true);
select throws_ok(format($$ select public.publish_template_version(%L) $$, :'version_a'), '42501', 'FORBIDDEN', 'SEC-08: a role that cannot edit templates cannot publish one');
reset role;

-- ── parents of school A ──────────────────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'parent_a2_user', 'tenant_id', :'tenant_a', 'app_role', 'parent')::text, true);
select throws_ok(format($$ select * from public.get_circular_targeted_guardians(%L) $$, :'circ_a'), '42501', 'FORBIDDEN', 'SEC-01: a parent cannot list the other parents of the school');
select throws_ok(format($$ select public.mark_circular_read(%L, %L) $$, :'circ_a', :'guardian_a'), '42501', 'FORBIDDEN', 'SEC-10: a parent cannot mark a circular read for another parent');
select throws_ok(format($$ select public.publish_template_version(%L) $$, :'version_a'), '42501', 'FORBIDDEN', 'SEC-08: a parent cannot publish a template');

select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'parent_a_user', 'tenant_id', :'tenant_a', 'app_role', 'parent')::text, true);
select is((select count(*)::int from public.circular_attachment where circular_id = :'circ_a'), 0, 'SEC-02: a parent does not see the attachment of a circular that is still a draft');
reset role;
select set_config('request.jwt.claims', '', true);

update public.circular set status = 'published', publish_at = now() - interval '1 minute' where id = :'circ_a';

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'parent_a_user', 'tenant_id', :'tenant_a', 'app_role', 'parent')::text, true);
select is((select count(*)::int from public.circular_attachment where circular_id = :'circ_a'), 1, 'once it is published, the parent it is addressed to sees the attachment');
select is((select count(*)::int from public.circular_audience), 0, 'SEC-02: audience rows are never shown to parents');
select is((public.mark_circular_read(:'circ_a'::uuid)).guardian_id, :'guardian_a'::uuid, 'a parent can still mark a circular read for themselves');
reset role;

-- ── the owner of school A keeps working ──────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', :'owner_a', 'tenant_id', :'tenant_a',
  'app_role', 'owner', 'campus_ids', json_build_array(:'campus_a'))::text, true);
select is((select array_agg(phone_e164) from public.get_circular_targeted_guardians(:'circ_a'::uuid)), array['+923005550001'], 'the school''s own owner still gets the circular audience');
select is((select total_targeted_guardians::int from public.v_circular_read_stats where circular_id = :'circ_a'), 1, 'and the read statistics view still works for staff');
select lives_ok(format($$ insert into public.circular_audience (circular_id, segment_id) values (%L, %L) $$, :'circ_a', :'segment_a'), 'staff can target their own circular at their own segment');
select throws_ok(format($$ insert into public.circular_audience (circular_id, segment_id) values (%L, %L) $$, :'circ_a2', :'segment_b'), '42501', null, 'SEC-02: but not at another school''s segment');
select is((public.mark_circular_read(:'circ_a2'::uuid, :'guardian_a2'::uuid)).guardian_id, :'guardian_a2'::uuid, 'the office can record a read on a parent''s behalf');
select is((public.publish_template_version(:'version_a'::uuid)).is_published, true, 'the owner can publish the school''s own template');
select is((select count(*)::int from public.comm_cost_ledger where tenant_id = :'tenant_a'), 1, 'and still sees the school''s own messaging cost rows');
reset role;

select * from finish();
rollback;
