-- Audit step 3.35 (DB-14, DB-17).
--
-- 1. Sixteen indexes that repeat another index on the same table, column for column. Fifteen sit next
--    to the unique index of a constraint, one next to the index of an exclusion constraint. Each one
--    cost a second write on every insert and update and was never chosen by the planner, because the
--    constraint's own index answers the same questions. The constraint indexes stay.
--
-- 2. The two masked transport-crew views. They are deliberately not "security invoker": the crew table
--    itself is readable only by the transport manager, HR, the principal and the owner, and these views
--    give every other member of staff the crew's name and phone with the CNIC masked. But they were
--    also writable. A signed-in member of staff with no rights on the crew table (a teacher, say) could
--    update or delete crew rows of their campus through v_transport_crew_public, because a write
--    through such a view is checked against the view's owner, not the caller. They are read-only now.
--    Crew are added, changed and removed through the table and its own rules, as the screens already do.
set lock_timeout = '5s';

drop index if exists public.idx_class_level_tenant_ordinal;
drop index if exists public.idx_staff_attendance_staff_date;
drop index if exists public.idx_att_day_enrol_date;
drop index if exists public.idx_att_lock_lookup;
drop index if exists public.idx_salary_structure_staff_validity;
drop index if exists public.idx_payroll_run_campus_period;
drop index if exists public.idx_employee_bank_detail_staff;
drop index if exists public.idx_template_placeholder_entity;
drop index if exists public.idx_comm_channel_chain_tenant;
drop index if exists public.idx_comm_opt_out_lookup;
drop index if exists public.idx_circular_audience_lookup;
drop index if exists public.idx_agg_campus_day_campus_day;
drop index if exists public.idx_syllabus_topic_unit;
drop index if exists public.idx_appraisal_cycle_staff;
drop index if exists public.idx_ptm_slot_lookup;
drop index if exists public.idx_stop_route;

revoke all on public.v_transport_crew_public from public, anon, authenticated;
revoke all on public.v_transport_route_crew  from public, anon, authenticated;
grant select on public.v_transport_crew_public to authenticated;
grant select on public.v_transport_route_crew  to authenticated;

comment on view public.v_transport_crew_public is
  'Crew of the caller''s campuses with the CNIC masked for roles that may not see it. Read-only. Deliberately runs with its owner''s rights: transport_crew itself is readable by a few roles only.';
comment on view public.v_transport_route_crew is
  'Current vehicle and crew of each route, CNIC masked. Read-only. Deliberately runs with its owner''s rights: transport_crew itself is readable by a few roles only.';
