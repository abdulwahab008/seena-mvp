-- pgTAP tests for audit step 2.26, part 1 (DB-01): audit rows are written without a lock and
-- linked into the school's chain afterwards; the log is append-only; the check finds a changed
-- row, a row removed from the middle and rows removed from the end; the linker and the nightly
-- check each do a bounded amount of work per run; a break that was looked into can be
-- acknowledged, and the check then carries on past that break and no other.
begin;
select plan(80);

select public.provision_tenant('test-chain-co', 'Chain Co', 'owner@chainco.test');
select id as tenant_id from public.tenant where slug = 'test-chain-co' \gset
select id as campus_id from public.campus where tenant_id = :'tenant_id' \gset
select gen_random_uuid() as owner_uid \gset
insert into auth.users (id, email, aud, role, encrypted_password) values (:'owner_uid', 'o@chainco.test', 'authenticated', 'authenticated', 'x');
insert into public.app_user (user_id, tenant_id, app_role, full_name) values (:'owner_uid', :'tenant_id', 'owner', 'Chain Owner');

-- ── the write path ────────────────────────────────────────────────────────
select ok((select prosrc !~* 'advisory' from pg_proc where oid = 'app.tg_audit_row()'::regprocedure),
  'DB-01: the audit trigger takes no lock');
select ok((select prosrc !~* 'row_hash' from pg_proc where oid = 'app.tg_audit_row()'::regprocedure),
  'DB-01: the audit trigger does not read or compute the chain');
select ok((select count(*) from public.audit_log where tenant_id = :'tenant_id') > 3, 'setting up a school writes audit rows');
select is((select count(*)::int from public.audit_log where tenant_id = :'tenant_id' and (chain_seq is not null or row_hash is not null or prev_hash is not null)), 0,
  'rows are written unlinked: no position and no hash yet');

insert into public.audit_log (tenant_id, action, table_name, after, prev_hash, row_hash, chain_seq)
values (:'tenant_id', 'insert', 'forged', '{"x":1}'::jsonb, repeat('a', 64), repeat('b', 64), 1);
select is((select count(*)::int from public.audit_log where tenant_id = :'tenant_id' and table_name = 'forged' and chain_seq is null and row_hash is null and prev_hash is null), 1,
  'a row cannot bring its own position or hash: whoever writes it, it starts unlinked');

-- ── linking ───────────────────────────────────────────────────────────────
select count(*) as n_rows from public.audit_log where tenant_id = :'tenant_id' \gset
select is(app.seal_audit_chain(:'tenant_id'::uuid), :'n_rows'::bigint, 'the linker links every waiting row');
select is((select count(*)::bigint from public.audit_log where tenant_id = :'tenant_id' and chain_seq is null), 0::bigint, 'nothing is left waiting');
select is((select min(chain_seq) || '-' || max(chain_seq) || '/' || count(distinct chain_seq) from public.audit_log where tenant_id = :'tenant_id'),
  '1-' || :'n_rows' || '/' || :'n_rows', 'positions run from 1 with no gap and no repeat');
select is((select bool_and(ord = chain_seq) from (select chain_seq, row_number() over (order by occurred_at, id) as ord from public.audit_log where tenant_id = :'tenant_id') x), true,
  'rows written together are linked in the order they were written');
select is(app.seal_audit_chain(:'tenant_id'::uuid), 0::bigint, 'running the linker again links nothing');
select is((select last_seq from app.audit_chain_state where tenant_id = :'tenant_id'), :'n_rows'::bigint, 'the linker records where the chain ends');
select is((select last_hash from app.audit_chain_state where tenant_id = :'tenant_id'),
  (select row_hash from public.audit_log where tenant_id = :'tenant_id' order by chain_seq desc limit 1), 'and the hash it ends on');

select status::text as st1, rows_checked as rc1, rows_waiting as rw1 from public.run_audit_chain_verification(:'tenant_id'::uuid) \gset
select is(:'st1'::text, 'ok', 'the check passes on a freshly linked chain');
select is(:'rc1'::bigint, :'n_rows'::bigint, 'and reports every row as checked');
select is(:'rw1'::bigint, 0::bigint, 'with none waiting');

-- A row that commits late carries an earlier time than rows already linked. It takes the next
-- position; it is not squeezed in between.
insert into public.audit_log (tenant_id, occurred_at, action, table_name, after)
values (:'tenant_id', now() - interval '1 day', 'insert', 'late_commit', '{"x":1}'::jsonb);
select is(app.seal_audit_chain(:'tenant_id'::uuid), 1::bigint, 'a row that arrives late is linked');
select is((select chain_seq from public.audit_log where tenant_id = :'tenant_id' and table_name = 'late_commit'), :'n_rows'::bigint + 1,
  'at the end of the chain, although its time is earlier');
select is((select status::text from public.run_audit_chain_verification(:'tenant_id'::uuid)), 'ok', 'and the check still passes');

-- Functions that write an audit row themselves used to break the chain check.
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :'owner_uid', 'tenant_id', :'tenant_id', 'app_role', 'owner', 'campus_ids', json_build_array(:'campus_id'))::text, true);
select public.set_two_step_required(true);
select status::text as st2, rows_checked as rc2 from public.run_audit_chain_verification(:'tenant_id'::uuid) \gset
reset role;
select is(:'st2'::text, 'ok', 'a directly written audit row no longer breaks the check (the owner runs it; waiting rows are linked first)');
select ok(:'rc2'::bigint > :'n_rows'::bigint + 1, 'and is part of the chain');

-- The hash text does not depend on the session.
set local timezone to 'Pacific/Auckland';
select is((select status::text from public.run_audit_chain_verification(:'tenant_id'::uuid)), 'ok', 'the check gives the same answer from a session in another time zone');
insert into public.campus (tenant_id, code, name) values (:'tenant_id', 'TZ', 'Other Zone Campus');
select ok(app.seal_audit_chain(:'tenant_id'::uuid) >= 1, 'and rows linked from such a session');
reset timezone;
select is((select status::text from public.run_audit_chain_verification(:'tenant_id'::uuid)), 'ok', 'check out the same');

-- ── append-only ───────────────────────────────────────────────────────────
select throws_ok(format($$ update public.audit_log set after = '{"x":2}'::jsonb where tenant_id = %L and chain_seq = 2 $$, :'tenant_id'),
  '42501', 'AUDIT_LOG_IS_APPEND_ONLY', 'a linked row cannot be changed, even by the database owner');
select throws_ok(format($$ update public.audit_log set chain_seq = 999 where tenant_id = %L and chain_seq = 2 $$, :'tenant_id'),
  '42501', 'AUDIT_LOG_IS_APPEND_ONLY', 'nor moved to another position');
insert into public.audit_log (tenant_id, action, table_name, after) values (:'tenant_id', 'insert', 'waiting_row', '{"x":1}'::jsonb);
select throws_ok(format($$ update public.audit_log set after = '{"x":2}'::jsonb where tenant_id = %L and table_name = 'waiting_row' $$, :'tenant_id'),
  '42501', 'AUDIT_LOG_IS_APPEND_ONLY', 'a row that is still waiting cannot be changed either');
select throws_ok(format($$ update public.audit_log set after = '{"x":2}'::jsonb, chain_seq = 5000, row_hash = repeat('c', 64) where tenant_id = %L and table_name = 'waiting_row' $$, :'tenant_id'),
  '42501', 'AUDIT_LOG_IS_APPEND_ONLY', 'and linking cannot be used to slip a change in');
set local role service_role;
select throws_ok(format($$ update public.audit_log set actor_user_id = null where tenant_id = %L and chain_seq = 2 $$, :'tenant_id'),
  '42501', 'AUDIT_LOG_IS_APPEND_ONLY', 'the service key cannot change a row');
select throws_ok(format($$ delete from public.audit_log where tenant_id = %L and chain_seq = 2 $$, :'tenant_id'),
  '42501', 'AUDIT_LOG_IS_APPEND_ONLY', 'nor delete one');
select throws_ok(format($$ delete from public.audit_log where tenant_id = %L and table_name = 'waiting_row' $$, :'tenant_id'),
  '42501', 'AUDIT_LOG_IS_APPEND_ONLY', 'nor one that is still waiting, which the check could not have missed');
reset role;
select throws_ok(format($$ delete from public.audit_log where tenant_id = %L and chain_seq = 2 $$, :'tenant_id'),
  '42501', 'AUDIT_LOG_IS_APPEND_ONLY', 'the database owner cannot delete a row without first switching the rule off');
select is(has_function_privilege('authenticated', 'app.seal_audit_chain(uuid,int)', 'execute'), false, 'a signed-in user cannot run the linker');
select is(has_function_privilege('authenticated', 'public.seal_audit_chain_now(int)', 'execute') or has_function_privilege('anon', 'public.seal_audit_chain_now(int)', 'execute'), false, 'not through the API either');
select is(has_function_privilege('service_role', 'public.seal_audit_chain_now(int)', 'execute'), true, 'the server can');
select is(has_function_privilege('authenticated', 'app.check_audit_chain(int)', 'execute'), false, 'nor the nightly check');
select is(has_function_privilege('authenticated', 'public.acknowledge_audit_chain_break(uuid,text)', 'execute')
       or has_function_privilege('anon', 'public.acknowledge_audit_chain_break(uuid,text)', 'execute')
       or has_function_privilege('service_role', 'public.acknowledge_audit_chain_break(uuid,text)', 'execute'), false,
  'acknowledging a break is for the database owner only: no API role can do it');
select is(has_function_privilege('anon', 'public.audit_chain_health()', 'execute'), false, 'a visitor cannot read the chain''s health');
select is(has_function_privilege('authenticated', 'public.audit_chain_health()', 'execute'), false, 'nor can a signed-in user');

-- ── what the check finds ──────────────────────────────────────────────────
select app.seal_audit_chain(:'tenant_id'::uuid);
select max(chain_seq) as tail from public.audit_log where tenant_id = :'tenant_id' \gset

savepoint middle;
select id as after_gap from public.audit_log where tenant_id = :'tenant_id' and chain_seq = 6 \gset
alter table public.audit_log disable trigger audit_log_no_delete;
delete from public.audit_log where tenant_id = :'tenant_id' and chain_seq = 5;
alter table public.audit_log enable trigger audit_log_no_delete;
select status::text as st3, broken_audit_log_id as id3, broken_reason as why3 from public.run_audit_chain_verification(:'tenant_id'::uuid) \gset
select is(:'st3'::text, 'broken', 'a row removed from the middle of the chain is found');
select is(:'id3'::uuid, :'after_gap'::uuid, 'at the row that follows the gap');
select matches(:'why3'::text, '1 row\(s\) are missing', 'and the reason says a row is missing');
rollback to savepoint middle;

savepoint tail;
alter table public.audit_log disable trigger audit_log_no_delete;
delete from public.audit_log where tenant_id = :'tenant_id' and chain_seq > :'tail'::bigint - 2;
alter table public.audit_log enable trigger audit_log_no_delete;
select status::text as st4, broken_reason as why4 from public.run_audit_chain_verification(:'tenant_id'::uuid) \gset
select is(:'st4'::text, 'broken', 'rows removed from the end of the chain are found');
select matches(:'why4'::text, 'missing from the end', 'and the reason says so');
rollback to savepoint tail;

select is((select status::text from public.run_audit_chain_verification(:'tenant_id'::uuid)), 'ok', 'with nothing removed the check passes');

-- ── the nightly check works in slices ─────────────────────────────────────
-- Every other school counts as checked, so the numbers below are this school's alone.
update app.audit_chain_state set checked_at = clock_timestamp(), check_started_at = null, check_seq = 0, check_hash = null, check_rows = 0 where tenant_id <> :'tenant_id';
update app.audit_chain_state set checked_at = null where tenant_id = :'tenant_id';
select count(*) as results_before from public.audit_chain_verification where tenant_id = :'tenant_id' \gset

select is(app.check_audit_chain(10), 10::bigint, 'one run of the nightly check walks no more rows than it is allowed');
select is((select check_seq || '/' || check_rows || '/' || (check_started_at is not null) from app.audit_chain_state where tenant_id = :'tenant_id'), '10/10/true',
  'and remembers where it stopped');
select is((select count(*) from public.audit_chain_verification where tenant_id = :'tenant_id'), :'results_before'::bigint, 'no result is recorded before the walk is finished');
select is(app.check_audit_chain(1000000), :'tail'::bigint - 10, 'the next run carries on from there to the end');
select is((select status::text || ' ' || rows_checked from public.audit_chain_verification where tenant_id = :'tenant_id' order by run_at desc, id desc limit 1), 'ok ' || :'tail',
  'and records one result for the whole walk');
select is((select check_seq || '/' || check_rows || '/' || (check_started_at is null) || '/' || (checked_at is not null) from app.audit_chain_state where tenant_id = :'tenant_id'), '0/0/true/true',
  'the walk after that starts from the top');
select is(app.check_audit_chain(1000000), 0::bigint, 'a school checked in the last twelve hours is not walked again');

savepoint sliced;
update app.audit_chain_state set checked_at = null where tenant_id = :'tenant_id';
alter table public.audit_log disable trigger audit_log_seal_only;
update public.audit_log set after = '{"forged":true}'::jsonb where tenant_id = :'tenant_id' and chain_seq = 15;
alter table public.audit_log enable trigger audit_log_seal_only;
select app.check_audit_chain(10);
select app.check_audit_chain(10);
select is((select status::text || ' ' || broken_chain_seq || ' ' || rows_checked from public.audit_chain_verification where tenant_id = :'tenant_id' order by run_at desc, id desc limit 1),
  'broken 15 15', 'a changed row is found by the slice that reaches it');
select is((select problem from public.audit_chain_health() where tenant_id = :'tenant_id'), 'broken', 'and the alert is told');

-- ── acknowledging a break that was looked into ────────────────────────────
select throws_ok(format('select public.acknowledge_audit_chain_break(%L, %L)', :'tenant_id', '  '), '22023', 'NOTE_REQUIRED', 'acknowledging a break needs a note');
select lives_ok(format('select public.acknowledge_audit_chain_break(%L, %L)', :'tenant_id', 'Row 15 was edited by hand during the incident of 3 March; compared with the backup.'),
  'a break that was looked into can be acknowledged');
select is((select note from app.audit_chain_known_break where tenant_id = :'tenant_id'), 'Row 15 was edited by hand during the incident of 3 March; compared with the backup.',
  'the note is kept');
select is((select count(*)::int from public.audit_chain_health() where tenant_id = :'tenant_id'), 0, 'the alert stops');
select throws_ok(format('select public.acknowledge_audit_chain_break(%L, %L)', :'tenant_id', 'again'), '23505', 'ALREADY_ACKNOWLEDGED', 'the same break is acknowledged once');
select is((select status::text || ' ' || rows_checked from public.run_audit_chain_verification(:'tenant_id'::uuid)), 'ok ' || :'tail',
  'the next check carries on past the acknowledged row and walks the rest');
select throws_ok(format('select public.acknowledge_audit_chain_break(%L, %L)', :'tenant_id', 'nothing wrong'), 'P0002', 'NOTHING_TO_ACKNOWLEDGE', 'a check that passed has nothing to acknowledge');

alter table public.audit_log disable trigger audit_log_seal_only;
update public.audit_log set after = '{"forged":"again"}'::jsonb where tenant_id = :'tenant_id' and chain_seq = 15;
alter table public.audit_log enable trigger audit_log_seal_only;
select is((select status::text || ' ' || broken_chain_seq from public.run_audit_chain_verification(:'tenant_id'::uuid)), 'broken 15', 'the same row changed again is a new break');
rollback to savepoint sliced;

savepoint other_row;
alter table public.audit_log disable trigger audit_log_seal_only;
update public.audit_log set after = '{"forged":true}'::jsonb where tenant_id = :'tenant_id' and chain_seq = 15;
alter table public.audit_log enable trigger audit_log_seal_only;
select public.run_audit_chain_verification(:'tenant_id'::uuid);
select public.acknowledge_audit_chain_break(:'tenant_id'::uuid, 'looked into');
alter table public.audit_log disable trigger audit_log_seal_only;
update public.audit_log set after = '{"forged":true}'::jsonb where tenant_id = :'tenant_id' and chain_seq = 20;
alter table public.audit_log enable trigger audit_log_seal_only;
select is((select status::text || ' ' || broken_chain_seq from public.run_audit_chain_verification(:'tenant_id'::uuid)), 'broken 20', 'and a different row changed later is still found');
rollback to savepoint other_row;

savepoint forged;
update app.audit_chain_state set checked_at = null where tenant_id = :'tenant_id';
-- Written later than the row whose position it takes, so the walk meets the real row first.
insert into public.audit_log (tenant_id, occurred_at, action, table_name, after) values (:'tenant_id', clock_timestamp(), 'insert', 'forged_twin', '{"x":1}'::jsonb);
alter table public.audit_log disable trigger audit_log_seal_only;
update public.audit_log
   set chain_seq = 10, row_hash = repeat('c', 64),
       prev_hash = (select o.prev_hash from public.audit_log o where o.tenant_id = :'tenant_id' and o.chain_seq = 10)
 where tenant_id = :'tenant_id' and table_name = 'forged_twin';
alter table public.audit_log enable trigger audit_log_seal_only;
select app.check_audit_chain(10);
select matches((select broken_reason from public.audit_chain_verification where tenant_id = :'tenant_id' order by run_at desc, id desc limit 1), 'two rows claim position 10',
  'a forged row at a taken position is found even when a slice ends on that position');
rollback to savepoint forged;

savepoint tail_ack;
alter table public.audit_log disable trigger audit_log_no_delete;
delete from public.audit_log where tenant_id = :'tenant_id' and chain_seq > :'tail'::bigint - 2;
alter table public.audit_log enable trigger audit_log_no_delete;
select public.run_audit_chain_verification(:'tenant_id'::uuid);
select public.acknowledge_audit_chain_break(:'tenant_id'::uuid, 'Two rows lost in the restore of 3 March.');
select is((select last_seq from app.audit_chain_state where tenant_id = :'tenant_id'), :'tail'::bigint - 2,
  'acknowledging rows missing from the end moves the end of the chain back to the last row that is there');
insert into public.audit_log (tenant_id, action, table_name, after) values (:'tenant_id', 'insert', 'after_ack', '{"x":1}'::jsonb);
select app.seal_audit_chain(:'tenant_id'::uuid);
select is((select chain_seq from public.audit_log where tenant_id = :'tenant_id' and table_name = 'after_ack'), :'tail'::bigint - 1, 'the next row is linked straight after it');
select is((select status::text from public.run_audit_chain_verification(:'tenant_id'::uuid)), 'ok', 'and the chain checks clean');
rollback to savepoint tail_ack;

savepoint moved_on;
alter table public.audit_log disable trigger audit_log_no_delete;
delete from public.audit_log where tenant_id = :'tenant_id' and chain_seq > :'tail'::bigint - 2;
alter table public.audit_log enable trigger audit_log_no_delete;
select public.run_audit_chain_verification(:'tenant_id'::uuid);
insert into public.audit_log (tenant_id, action, table_name, after) values (:'tenant_id', 'insert', 'after_loss', '{"x":1}'::jsonb);
select app.seal_audit_chain(:'tenant_id'::uuid);
select throws_ok(format('select public.acknowledge_audit_chain_break(%L, %L)', :'tenant_id', 'lost rows'), '55000', 'CHAIN_MOVED_ON',
  'if rows were linked after the check, it has to be run again first');
select matches((select broken_reason from public.run_audit_chain_verification(:'tenant_id'::uuid)), '2 row\(s\) are missing from the chain before this one',
  'the new check reports the same loss as a gap before the first new row');
select public.acknowledge_audit_chain_break(:'tenant_id'::uuid, 'Two rows lost in the restore of 3 March.');
select is((select status::text from public.run_audit_chain_verification(:'tenant_id'::uuid)), 'ok', 'acknowledged, the chain checks clean across the gap');
rollback to savepoint moved_on;

-- ── health for the alert ──────────────────────────────────────────────────
select is((select count(*)::int from public.audit_chain_health() where tenant_id = :'tenant_id'), 0, 'a healthy chain raises nothing');
insert into public.audit_log (tenant_id, occurred_at, action, table_name, after)
values (:'tenant_id', now() - interval '2 hours', 'insert', 'stuck_row', '{"x":1}'::jsonb);
select is((select count(*)::int from public.audit_chain_health() where tenant_id = :'tenant_id'), 0,
  'an old row waiting while the linker is serving the school raises nothing: it is working through a backlog');
update app.audit_chain_state set updated_at = now() - interval '1 hour' where tenant_id = :'tenant_id';
select is((select problem from public.audit_chain_health() where tenant_id = :'tenant_id'), 'waiting',
  'a row that has waited more than half an hour with the linker not serving the school is reported');
select app.seal_audit_chain(:'tenant_id'::uuid);
select is((select count(*)::int from public.audit_chain_health() where tenant_id = :'tenant_id'), 0, 'and no longer once it is linked');

-- ── rows written by the old trigger ───────────────────────────────────────
-- A second school whose rows are put back into the old shape: hashed and linked at write time,
-- no position. Half are hashed in UTC text and half in Pakistan time, as on a database that was
-- moved to Pakistan time part-way (20260806001300). One row is then changed and one removed.
select public.provision_tenant('test-chain-old', 'Old Chain Co', 'owner@oldchain.test');
select id as old_tenant from public.tenant where slug = 'test-chain-old' \gset
savepoint budget;
select is(app.seal_audit_chain(null, 7), 7::bigint, 'one run of the linker links no more rows than it is allowed, whatever is waiting');
rollback to savepoint budget;
select set_config('t.old_tenant', :'old_tenant', false);
alter table public.audit_log disable trigger audit_log_seal_only;
do $$
declare
  r record; v_prev text; v_hash text; v_i int := 0;
begin
  for r in select * from public.audit_log where tenant_id = current_setting('t.old_tenant')::uuid order by occurred_at, id loop
    v_i := v_i + 1;
    perform set_config('TimeZone', case when v_i <= 20 then 'UTC' else 'Asia/Karachi' end, true);
    v_hash := app.fn_audit_row_hash(v_prev, r.tenant_id, r.campus_id, r.occurred_at, r.actor_user_id, r.actor_role::text, r.action::text,
                                    r.table_name, r.row_id, r.before, r.after, r.changed_columns);
    update public.audit_log set prev_hash = v_prev, row_hash = v_hash where id = r.id and occurred_at = r.occurred_at;
    v_prev := v_hash;
  end loop;
end $$;
reset timezone;
select count(*) as old_rows from public.audit_log where tenant_id = :'old_tenant' \gset
select id as changed_id from public.audit_log where tenant_id = :'old_tenant' order by occurred_at, id limit 1 offset 9 \gset
select id as removed_id from public.audit_log where tenant_id = :'old_tenant' order by occurred_at, id limit 1 offset 29 \gset
select id as after_removed_id from public.audit_log where tenant_id = :'old_tenant' order by occurred_at, id limit 1 offset 30 \gset
update public.audit_log set after = jsonb_build_object('changed', true) where id = :'changed_id';
alter table public.audit_log disable trigger audit_log_no_delete;
delete from public.audit_log where id = :'removed_id';
alter table public.audit_log enable trigger audit_log_no_delete;
alter table public.audit_log enable trigger audit_log_seal_only;

select is(app.seal_audit_chain(:'old_tenant'::uuid), :'old_rows'::bigint - 1, 'rows written by the old trigger are given a place in the new chain');
select is((select old_rows_checked || '/' || old_rows_flagged from app.audit_chain_state where tenant_id = :'old_tenant'), (:'old_rows'::bigint - 1) || '/2',
  'their old links are checked on the way: UTC and Pakistan-time hashes both pass, the two damaged places do not');
select is((select count(*)::int from public.audit_chain_verification where tenant_id = :'old_tenant' and status = 'broken' and broken_audit_log_id = :'changed_id' and broken_reason like '%does not match the hash it was written with%'), 1,
  'the changed row is recorded, not silently re-linked');
select is((select count(*)::int from public.audit_chain_verification where tenant_id = :'old_tenant' and status = 'broken' and broken_audit_log_id = :'after_removed_id' and broken_reason like '%no longer there%'), 1,
  'and so is the row that followed the removed one');
select is((select status::text from public.run_audit_chain_verification(:'old_tenant'::uuid)), 'ok', 'from then on the rebuilt chain checks clean');

-- ── schedule ──────────────────────────────────────────────────────────────
select is((select string_agg(jobname || ' ' || schedule, ', ' order by jobname) from app.scheduled_job where jobname like 'audit_chain_%'),
  'audit_chain_seal * * * * *, audit_chain_verify */10 19-23 * * *', 'the linker runs every minute and the check through the night');

select * from finish();
rollback;
