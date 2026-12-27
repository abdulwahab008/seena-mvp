-- Audit UX-04: one count of everything waiting for the signed-in person's decision.
--
-- Requests that need an approval are spread over about twenty screens (staff leave, student leave,
-- attendance corrections, bonafide requests, vouchers, settlements, unlocks ...). Nothing counted
-- them, so a principal had to open each screen to learn whether anything was waiting.
--
-- approvals_inbox() returns one row per queue this person can decide, with how many items are
-- waiting for them and since when the oldest has waited. It only reads:
--
--   * It runs with the caller's own rights (security invoker), so row-level security decides which
--     rows it can see at all, exactly as on the queue's own screen. It grants nothing.
--   * On top of that each queue repeats the rule of the function that takes the decision (named in
--     the comment beside it): the roles allowed, the campus, "not your own request", and for the
--     stepped queues whose turn it is. A number shown here is therefore something this person can
--     act on, not merely something they can see.
--
-- A queue the caller's role never decides is left out altogether rather than returned as zero.

create or replace function public.approvals_inbox()
returns table (queue text, waiting integer, oldest_at timestamptz)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_role     text   := app.auth_role();
  v_uid      uuid   := (select auth.uid());
  v_campuses uuid[] := coalesce(app.auth_campus_ids(), '{}'::uuid[]);
  -- The owner and the super admin decide at every campus and are exempt from most "not your own" rules.
  v_all      boolean;
  v_today    date   := (now() at time zone 'Asia/Karachi')::date;
  v_n        integer;
  v_oldest   timestamptz;
begin
  if v_uid is null or v_role is null or v_role in ('parent', 'student') then
    return;
  end if;
  v_all := v_role in ('super_admin', 'owner');

  -- Staff leave: fn_decide_leave_application, and advance_leave_approval where the leave type has
  -- an approval chain. With a chain the application waits for the role of its current step only;
  -- an escalated step waits for the owner. Nobody decides their own application.
  if v_role in ('super_admin', 'owner', 'principal', 'hr_manager') then
    return query
    select 'staff_leave'::text, count(*)::integer, min(a.submitted_at)::timestamptz
      from public.leave_application a
      left join lateral (
        select st.decision, st.effective_approver_role::text as waits_for
          from public.leave_approval_step st
         where st.application_id = a.id and st.decision in ('pending', 'escalated')
         order by st.step_no
         limit 1
      ) step on true
     where a.status = 'pending'
       and not exists (select 1 from public.staff s where s.id = a.staff_id and s.user_id = v_uid)
       and (step.decision is null
            or (step.decision = 'pending' and (v_all or step.waits_for = v_role))
            or (step.decision = 'escalated' and v_all and step.waits_for <> v_role));
  end if;

  -- Student leave requests from parents: decide_student_leave.
  if v_role in ('owner', 'super_admin', 'principal', 'vice_principal', 'admissions_officer', 'receptionist', 'class_teacher', 'head_of_department') then
    return query
    select 'student_leave'::text, count(*)::integer, min(a.created_at)::timestamptz
      from public.student_leave_application a
     where a.status = 'pending' and (v_all or a.campus_id = any (v_campuses));
  end if;

  -- Attendance corrections: approve_attendance_correction / reject_attendance_correction.
  if v_role in ('super_admin', 'owner', 'principal') then
    return query
    select 'attendance_correction'::text, count(*)::integer, min(a.requested_at)::timestamptz
      from public.attendance_correction_request a
     where a.status = 'pending';
  end if;

  -- Bonafide certificate requests: approve_certificate_request / reject_certificate_request.
  if v_role in ('super_admin', 'owner', 'principal', 'admissions_officer') then
    return query
    select 'bonafide_request'::text, count(*)::integer, min(a.created_at)::timestamptz
      from public.certificate_request a
     where a.status = 'pending' and (v_all or a.campus_id = any (v_campuses));
  end if;

  -- Transport requests: decide_transport_request (app.fn_transport_assert_manager).
  if v_role in ('owner', 'super_admin', 'principal', 'vice_principal', 'transport_manager') then
    return query
    select 'transport_request'::text, count(*)::integer, min(a.created_at)::timestamptz
      from public.transport_request a
     where a.status = 'pending' and (v_all or a.campus_id = any (v_campuses));
  end if;

  -- Hostel mess-off: decide_mess_off (app.fn_hostel_staff: leadership on the campus, or a warden of
  -- one of its blocks, whatever their role). Past requests are left out, as on the mess screen.
  select count(*)::integer, min(a.created_at)::timestamptz into v_n, v_oldest
    from public.hostel_mess_off a
   where a.status = 'pending' and a.ends_on >= v_today and app.fn_hostel_staff(a.tenant_id, a.campus_id);
  if v_n > 0 or v_role in ('owner', 'super_admin', 'principal', 'vice_principal') then
    queue := 'mess_off'; waiting := v_n; oldest_at := v_oldest;
    return next;
  end if;

  -- Result re-checks: decide_result_recheck (app.fn_assert_exam_admin).
  if v_role in ('super_admin', 'owner', 'principal', 'vice_principal', 'exam_controller') then
    return query
    select 'result_recheck'::text, count(*)::integer, min(a.requested_at)::timestamptz
      from public.result_recheck a
     where a.status = 'requested' and (v_all or a.campus_id = any (v_campuses));
  end if;

  -- Parent portal claims that need a person to look: resolve_guardian_claim.
  if v_role in ('admissions_officer', 'principal', 'vice_principal', 'owner', 'super_admin') then
    return query
    select 'guardian_claim'::text, count(*)::integer, min(a.created_at)::timestamptz
      from public.guardian_claim a
     where a.status = 'manual_review' and (v_all or a.campus_id = any (v_campuses));
  end if;

  -- Campus transfers: decide_campus_transfer. The receiving campus decides.
  if v_role in ('super_admin', 'owner', 'principal') then
    return query
    select 'campus_transfer'::text, count(*)::integer, min(a.requested_at)::timestamptz
      from public.campus_transfer a
     where a.status = 'requested' and (v_all or a.to_campus_id = any (v_campuses));
  end if;

  -- Withdrawal settlements: decide_fee_settlement. Two steps. The principal's step is open until a
  -- principal or the owner has approved, and never for the person who proposed it; the owner may
  -- decide at any point and their approval is final. The super admin has no part in it.
  if v_role = 'owner' then
    return query
    select 'fee_settlement'::text, count(*)::integer, min(a.created_at)::timestamptz
      from public.fee_settlement a
     where a.status = 'pending';
  elsif v_role = 'principal' then
    return query
    select 'fee_settlement'::text, count(*)::integer, min(a.created_at)::timestamptz
      from public.fee_settlement a
     where a.status = 'pending'
       and a.campus_id = any (v_campuses)
       and a.proposed_by is distinct from v_uid
       and not exists (
             select 1 from public.fee_settlement_approval d
              where d.settlement_id = a.id and d.role in ('principal', 'owner') and d.decision = 'approved');
  end if;

  -- Security deposit refunds: approve_deposit_refund. There is no request row: a deposit is waiting
  -- when it is still held, not yet approved, and the student's no-dues clearance is complete.
  if v_role in ('owner', 'super_admin', 'principal') then
    return query
    select 'deposit_refund'::text, count(*)::integer, min(c.requested_at)::timestamptz
      from public.security_deposit d
      join public.no_dues_clearance c on c.enrolment_id = d.enrolment_id and c.status = 'cleared'
     where d.status = 'held' and d.approved_at is null
       and (v_all or (d.campus_id = any (v_campuses) and c.requested_by is distinct from v_uid));
  end if;

  -- Expense vouchers: decide_expense_voucher. A voucher above the approver's limit is not theirs.
  if v_role in ('super_admin', 'owner', 'principal', 'vice_principal') then
    return query
    select 'expense_voucher'::text, count(*)::integer, min(a.created_at)::timestamptz
      from public.expense_voucher a
     where a.status = 'pending_approval'
       and (v_all or (a.campus_id = any (v_campuses) and a.created_by is distinct from v_uid))
       and app.fn_expense_role_rank(v_role::public.app_role) >= app.fn_expense_role_rank(a.required_approver_role);
  end if;

  -- Petty cash replenishment: decide_petty_cash_replenishment.
  if v_role in ('principal', 'owner', 'super_admin') then
    return query
    select 'petty_cash'::text, count(*)::integer, min(a.requested_at)::timestamptz
      from public.petty_cash_reconciliation a
     where a.status = 'pending'
       and (v_all or (a.campus_id = any (v_campuses) and a.requested_by is distinct from v_uid));
  end if;

  -- Break-glass unlocks of signed-off marks: fn_break_glass_unlock / reject_mark_unlock.
  if v_role in ('super_admin', 'owner', 'principal') then
    return query
    select 'mark_unlock'::text, count(*)::integer, min(a.requested_at)::timestamptz
      from public.mark_unlock_request a
     where a.status = 'pending'
       and (v_all or (a.campus_id = any (v_campuses) and a.requested_by is distinct from v_uid));
  end if;

  -- Purchase requisitions: the view already keeps each requisition to the role of its current level
  -- (app.fn_requisition_actor_check). The levels are set per school, so any role may have some.
  select count(*)::integer, min(q.submitted_at)::timestamptz into v_n, v_oldest
    from public.v_requisition_approval_queue q
   where v_all or q.campus_id = any (v_campuses);
  if v_n > 0 or v_role in ('owner', 'super_admin', 'principal') then
    queue := 'purchase_requisition'; waiting := v_n; oldest_at := v_oldest;
    return next;
  end if;

  -- Payroll runs: fn_approve_payroll_run. Approval leaves the status as it is, so an approved run
  -- that has not been locked yet is told apart by approved_at.
  if v_all then
    return query
    select 'payroll_run'::text, count(*)::integer, min(a.generated_at)::timestamptz
      from public.payroll_run a
     where a.status = 'pending_approval' and a.approved_at is null;
  end if;

  -- Concession awards: decide_concession_award. Each scheme names the role that approves it.
  select count(*)::integer, min(a.created_at)::timestamptz into v_n, v_oldest
    from public.concession_award a
    join public.concession_scheme s on s.id = a.scheme_id
   where a.status = 'pending'
     and (v_all or (s.approver_role::text = v_role and a.campus_id = any (v_campuses)));
  if v_n > 0 or v_role in ('owner', 'super_admin', 'principal') then
    queue := 'concession_award'; waiting := v_n; oldest_at := v_oldest;
    return next;
  end if;

  -- Changes to one student's fee amounts: decide_fee_plan_override. The line does not record when
  -- the change was proposed, so no "oldest" is given.
  if v_role in ('super_admin', 'owner', 'principal') then
    return query
    select 'fee_plan_override'::text, count(*)::integer, null::timestamptz
      from public.fee_plan_line l
      join public.fee_plan p on p.id = l.plan_id
     where l.override_status = 'pending_approval' and (v_all or p.campus_id = any (v_campuses));
  end if;

  -- Teachers' notes for parents, where the campus asks for the principal's approval: moderate_student_remark.
  if v_role in ('super_admin', 'owner', 'principal') then
    return query
    select 'parent_note'::text, count(*)::integer, min(v.created_at)::timestamptz
      from public.student_remark_version v
      join public.student_remark r on r.id = v.remark_id
     where v.status = 'pending' and (v_all or r.campus_id = any (v_campuses));
  end if;

  -- Qualifications staff added to their own record: verify_staff_qualification. Never your own.
  if v_role in ('super_admin', 'owner', 'principal', 'hr_manager') then
    return query
    select 'staff_qualification'::text, count(*)::integer, min(a.created_at)::timestamptz
      from public.staff_qualification a
     where a.verification_status = 'pending'
       and a.staff_id is distinct from v_uid
       and not exists (select 1 from public.staff s where s.id = a.staff_record_id and s.user_id = v_uid);
  end if;

  -- Cover arrangements left over after a leave was cancelled: set_substitution_outcome.
  if v_role in ('super_admin', 'owner', 'principal') then
    return query
    select 'substitution_review'::text, count(*)::integer, min(a.created_at)::timestamptz
      from public.timetable_substitution a
     where a.status = 'review' and (v_all or a.campus_id = any (v_campuses));
  end if;
end;
$$;

comment on function public.approvals_inbox() is
  'Audit UX-04. One row per approval queue the caller can decide: how many items wait for them and since when. Read-only, caller''s rights.';

revoke all on function public.approvals_inbox() from public, anon;
grant execute on function public.approvals_inbox() to authenticated;

-- The counts run on every page (the header shows the total), so each must cost what is waiting, not
-- what has ever been filed. The queues that had no index on their "waiting" rows get a small one.
create index if not exists idx_fee_plan_line_override_pending on public.fee_plan_line (plan_id) where override_status = 'pending_approval';
create index if not exists idx_leave_application_pending on public.leave_application (submitted_at) where status = 'pending';
create index if not exists idx_staff_qualification_pending on public.staff_qualification (created_at) where verification_status = 'pending';
create index if not exists idx_timetable_substitution_review on public.timetable_substitution (campus_id) where status = 'review';
create index if not exists idx_hostel_mess_off_pending on public.hostel_mess_off (campus_id, ends_on) where status = 'pending';
create index if not exists idx_no_dues_clearance_cleared on public.no_dues_clearance (enrolment_id) where status = 'cleared';

-- The leadership "Today" lists (sections that have not marked, students absent) refused an owner
-- whose sign-in carried no campus: an owner created after their campus is not linked to it, and
-- the page then showed its figures but "could not load" the two lists. Everywhere else the owner
-- and the super admin are let in by their role for any campus of their own school, and the view
-- behind the figures already does that. The check now does the same; principals and vice
-- principals are still held to their own campuses.
create or replace function app.fn_can_see_principal_today(p_campus_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select app.auth_role() in ('owner', 'super_admin', 'principal', 'vice_principal')
     and (app.auth_role() in ('owner', 'super_admin') or p_campus_id = any(app.auth_campus_ids()))
     and exists (select 1 from public.campus c where c.id = p_campus_id and c.tenant_id = app.auth_tenant_id());
$$;
