-- Audit step 1.18: admissions.
--
--   ACAD-06  A principal could open the Walk-in Desk and fill in the form, and the admission then
--            failed at the last step: fn_quick_admission allowed a principal, the function it
--            calls to create the student did not. The same refusal met a principal who pressed
--            Enrol on an accepted offer, or tried to record the admission fee.
--   ACAD-13  An application could not be rejected or withdrawn. It stayed "submitted", kept its
--            place in every list, and blocked the family from applying again in the same session.
--   ACAD-14  The Walk-in Desk wrote every mandatory document down as "verified" although nobody
--            had been asked to look at one, and left the student's father's name empty.

-- ── ACAD-13: how and why an application was closed ───────────────────────────────────────────
alter table public.admission_application
  add column if not exists closed_at    timestamptz,
  add column if not exists closed_by    uuid references public.app_user(user_id),
  add column if not exists close_reason text;

alter table public.admission_application drop constraint if exists chk_application_close_reason;
alter table public.admission_application add constraint chk_application_close_reason
  check (closed_at is null or length(btrim(coalesce(close_reason, ''))) >= 3);

comment on column public.admission_application.close_reason is
  'Why the school rejected the application or the family withdrew it. Set together with closed_at and closed_by.';

-- One body for both endings, so the seat, the waitlist place, the interview and the test seat are
-- released the same way whichever one it is.
--
--   rejected   the school's decision. Only before an offer: once an offer is out, the family's
--              answer is recorded on the offer, or the application is withdrawn.
--   withdrawn  the family's decision. Any time before the child is enrolled. An offer that is
--              still open or was accepted is closed, which frees its seat for the waitlist.
--
-- An admission fee already received is NOT reversed here. It stays in the accounts as received;
-- the amount is returned to the caller so the desk knows there is money to settle with the family.
create or replace function app.fn_close_application(p_application_id uuid, p_outcome public.application_status, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_app       public.admission_application%rowtype;
  v_wait      public.admission_waitlist%rowtype;
  v_reason    text := btrim(coalesce(p_reason, ''));
  v_note      text;
  v_offers    int := 0;
  v_fee_paisa bigint := 0;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'admissions_officer') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_outcome is null or p_outcome not in ('rejected', 'withdrawn') then
    raise exception 'INVALID_OUTCOME' using errcode = '22023';
  end if;
  if length(v_reason) < 3 then
    raise exception 'REASON_REQUIRED' using errcode = '23514';
  end if;

  select * into v_app from public.admission_application
   where id = p_application_id and tenant_id = app.auth_tenant_id()
     for update;
  if not found then
    raise exception 'APPLICATION_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform app.fn_assert_campus_access(v_app.campus_id);

  if v_app.status = 'enrolled' then
    raise exception 'APPLICATION_ALREADY_ENROLLED' using errcode = '55000';
  end if;
  if v_app.status in ('declined', 'lapsed', 'rejected', 'withdrawn') then
    raise exception 'APPLICATION_ALREADY_CLOSED' using errcode = '55000';
  end if;
  if p_outcome = 'rejected' and v_app.status in ('offered', 'accepted') then
    raise exception 'OFFER_ALREADY_MADE' using errcode = '55000';
  end if;

  v_note := case p_outcome when 'rejected' then 'Application rejected' else 'Application withdrawn' end;

  update public.admission_application
     set status = p_outcome, closed_at = clock_timestamp(), closed_by = auth.uid(), close_reason = v_reason
   where id = v_app.id;

  -- An open or accepted offer holds a seat. Closing it lets the offer trigger hand the seat to the
  -- next family on the waitlist.
  update public.admission_offer
     set status = 'declined', decline_reason = 'other', responded_at = clock_timestamp(),
         expiry_paused_at = null, expiry_pause_reason = null
   where application_id = v_app.id and status in ('issued', 'accepted');
  get diagnostics v_offers = row_count;

  select coalesce(sum(p.amount_paisa), 0) into v_fee_paisa
    from public.admission_fee_payment p
    join public.admission_offer o on o.id = p.offer_id
   where o.application_id = v_app.id and p.consumed_by_enrolment_id is null;

  select * into v_wait from public.admission_waitlist
   where application_id = v_app.id and status in ('waiting', 'offer_pending');
  if found then
    update public.admission_waitlist
       set status = 'withdrawn', removed_at = clock_timestamp(), removal_reason = v_note, removed_by = auth.uid(), position = null
     where id = v_wait.id;
    if v_wait.status = 'waiting' then
      perform app.fn_renumber_waitlist(v_wait.campus_id, v_wait.session_id, v_wait.class_level_id);
    else
      -- This applicant had been promoted and was holding a seat: it goes to the next in the queue.
      perform app.fn_promote_waitlist_internal(v_wait.campus_id, v_wait.session_id, v_wait.class_level_id);
    end if;
  end if;

  -- What was still to come is called off; what already happened stays on record.
  update public.admission_interview
     set status = 'cancelled'
   where application_id = v_app.id and status = 'scheduled' and starts_at > now();

  update public.admission_test_candidate
     set cancelled_at = clock_timestamp(), cancelled_reason = v_note
   where application_id = v_app.id and cancelled_at is null and attendance = 'pending';

  return jsonb_build_object('status', p_outcome, 'offer_closed', v_offers > 0, 'fee_received_paisa', v_fee_paisa);
end;
$$;

revoke execute on function app.fn_close_application(uuid, public.application_status, text) from public, anon, authenticated;

create or replace function public.reject_application(p_application_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return app.fn_close_application(p_application_id, 'rejected', p_reason);
end;
$$;

create or replace function public.withdraw_application(p_application_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return app.fn_close_application(p_application_id, 'withdrawn', p_reason);
end;
$$;

revoke execute on function public.reject_application(uuid, text) from public, anon;
revoke execute on function public.withdraw_application(uuid, text) from public, anon;
grant execute on function public.reject_application(uuid, text) to authenticated;
grant execute on function public.withdraw_application(uuid, text) to authenticated;

-- A withdrawn application no longer blocks the family from applying again (a rejected one never
-- did, but nothing could set it).
CREATE OR REPLACE FUNCTION public.fn_submit_application(p_enquiry_id uuid, p_group_applied academic_group DEFAULT NULL::academic_group, p_prev_school text DEFAULT NULL::text, p_prev_class_passed text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_enquiry   public.admission_enquiry%rowtype;
  v_ordinal   smallint;
  v_group     public.academic_group;
  v_seq       int;
  v_app_no    text;
  v_app_id    uuid;
  v_checklist jsonb;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'admissions_officer') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_enquiry from public.admission_enquiry where id = p_enquiry_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'ENQUIRY_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_enquiry.status <> 'open' then
    raise exception 'ENQUIRY_NOT_OPEN' using errcode = '55000';
  end if;

  if exists (
    select 1 from public.admission_application aa
      join public.admission_enquiry e on e.id = aa.enquiry_id
     where aa.tenant_id = v_enquiry.tenant_id and aa.session_id = v_enquiry.session_id
       and aa.status not in ('declined', 'lapsed', 'rejected', 'withdrawn', 'test_absent')
       and lower(btrim(e.child_name)) = lower(btrim(v_enquiry.child_name))
       and e.dob = v_enquiry.dob and e.phone_e164 = v_enquiry.phone_e164
  ) then
    raise exception 'DUPLICATE_APPLICATION' using errcode = '23505';
  end if;

  select ordinal into v_ordinal from public.class_level where id = v_enquiry.class_applied_id;

  if v_ordinal between 10 and 13 then
    if p_group_applied is null then
      raise exception 'Group is required for classes 9-12' using errcode = '23514';
    end if;
    v_group := p_group_applied;
  else
    v_group := null;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('doc_type', doc_type, 'is_mandatory', is_mandatory, 'min_count', min_count)), '[]'::jsonb)
    into v_checklist
    from app.fn_active_checklist(v_enquiry.campus_id, v_ordinal, null, current_date);

  insert into public.application_no_counter (campus_id, session_id)
  values (v_enquiry.campus_id, v_enquiry.session_id)
  on conflict (campus_id, session_id) do nothing;

  update public.application_no_counter
     set next_seq = next_seq + 1
   where campus_id = v_enquiry.campus_id and session_id = v_enquiry.session_id
  returning next_seq - 1 into v_seq;

  v_app_no := 'APP-' || to_char(now(), 'YYYY') || '-' || lpad(v_seq::text, 5, '0');

  insert into public.admission_application (
    tenant_id, campus_id, session_id, enquiry_id, application_no, class_applied_id, group_applied,
    submitted_by, prev_school, prev_class_passed, checklist_snapshot
  ) values (
    app.auth_tenant_id(), v_enquiry.campus_id, v_enquiry.session_id, p_enquiry_id, v_app_no, v_enquiry.class_applied_id, v_group,
    auth.uid(), p_prev_school, p_prev_class_passed, v_checklist
  )
  returning id into v_app_id;

  update public.admission_enquiry set status = 'converted' where id = p_enquiry_id;

  return v_app_id;
end;
$$;

-- A closed application cannot be given an offer. The screen never showed the button, but the
-- function accepted any application.
CREATE OR REPLACE FUNCTION public.fn_issue_offer(p_application_id uuid, p_admission_fee_amount numeric, p_valid_days integer DEFAULT 7)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_app      public.admission_application%rowtype;
  v_available int;
  v_offer_id uuid;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'admissions_officer') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_app from public.admission_application where id = p_application_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'APPLICATION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_app.status in ('rejected', 'withdrawn', 'enrolled') then
    raise exception 'APPLICATION_CLOSED' using errcode = '55000';
  end if;

  if not public.fn_application_docs_complete(p_application_id) then
    raise exception 'DOCUMENTS_INCOMPLETE' using errcode = '55000';
  end if;

  v_available := app.fn_available_seats(v_app.class_applied_id, v_app.session_id, v_app.campus_id);
  -- A waitlisted applicant promoted to offer_pending already holds a seat; that hold is theirs to use.
  if exists (select 1 from public.admission_waitlist where application_id = p_application_id and status = 'offer_pending') then
    v_available := v_available + 1;
  end if;
  if v_available <= 0 then
    raise exception 'NO_SEATS_AVAILABLE'
      using errcode = '23514', detail = format('class_level_id=%s session_id=%s', v_app.class_applied_id, v_app.session_id);
  end if;

  insert into public.admission_offer (tenant_id, application_id, class_level_id, admission_fee_amount, issued_by, expires_at)
  values (
    app.auth_tenant_id(), p_application_id, v_app.class_applied_id, p_admission_fee_amount, auth.uid(),
    ((((now() at time zone 'Asia/Karachi')::date + p_valid_days) + time '23:59:59') at time zone 'Asia/Karachi')
  )
  returning id into v_offer_id;

  -- The seat is now held by the offer, so the waitlist hold is released rather than counted twice.
  update public.admission_waitlist
     set status = 'withdrawn', removed_at = now(), removal_reason = 'Offer issued', removed_by = auth.uid()
   where application_id = p_application_id and status = 'offer_pending';

  update public.admission_application set status = 'offered' where id = p_application_id;

  return v_offer_id;
end;
$$;

-- ── ACAD-06: the principal can finish an admission ───────────────────────────────────────────
-- Recording the admission fee: the principal joins the accountant and the admissions officer.
-- Reconciling a cheque against the bank statement stays with the owner and the accountant.
CREATE OR REPLACE FUNCTION public.record_admission_fee_payment(p_offer_id uuid, p_amount_paisa bigint, p_mode fee_payment_mode, p_reference_no text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_offer         public.admission_offer%rowtype;
  v_campus        uuid;
  v_status        public.admission_fee_payment_status;
  v_id            uuid;
  v_required      bigint;
  v_covered_paisa bigint;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'accountant', 'admissions_officer') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_amount_paisa <= 0 then
    raise exception 'AMOUNT_MUST_BE_POSITIVE' using errcode = '23514';
  end if;

  select * into v_offer from public.admission_offer where id = p_offer_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'OFFER_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_offer.status <> 'accepted' then
    raise exception 'OFFER_NOT_ACCEPTED' using errcode = '55000';
  end if;
  select campus_id into v_campus from public.admission_application where id = v_offer.application_id;
  perform app.fn_assert_campus_access(v_campus);

  v_status := case when p_mode in ('cash', 'online') then 'reconciled' else 'provisional' end;

  insert into public.admission_fee_payment (
    tenant_id, campus_id, offer_id, amount_paisa, mode, status, reference_no, recorded_by
  ) values (
    app.auth_tenant_id(), v_campus, p_offer_id, p_amount_paisa, p_mode, v_status, p_reference_no, auth.uid()
  )
  returning id into v_id;

  -- AC3: pause the expiry clock here, the moment enough money (some of
  -- it still unreconciled) is on record — not inside fn_enrol_from_offer,
  -- since a later exception raised from that same call would roll back
  -- this update along with everything else in that failed statement.
  if v_status = 'provisional' then
    v_required := round(v_offer.admission_fee_amount * 100)::bigint;
    select coalesce(sum(amount_paisa), 0) into v_covered_paisa from public.admission_fee_payment where offer_id = p_offer_id;
    if v_covered_paisa >= v_required then
      update public.admission_offer
         set expiry_paused_at = clock_timestamp(),
             expiry_pause_reason = 'Awaiting bank reconciliation of a provisionally received admission fee payment.'
       where id = p_offer_id and expiry_paused_at is null;
    end if;
  end if;

  return v_id;
end;
$$;

-- Enrolling from an accepted offer: the principal is added. The function also takes who the parent
-- on the enquiry is (ACAD-14), so the guardian is linked as the father, mother or guardian the
-- desk was told, not guessed from whether two names happen to match. A new argument changes the
-- signature, so the old function is dropped first; every existing call keeps working because the
-- argument is last and optional.
drop function if exists public.fn_enrol_from_offer(uuid, public.gender, uuid, uuid, text, text, text, text, text, text, text, uuid);
CREATE OR REPLACE FUNCTION public.fn_enrol_from_offer(p_offer_id uuid, p_gender gender, p_payment_id uuid DEFAULT NULL::uuid, p_waiver_id uuid DEFAULT NULL::uuid, p_name_ur text DEFAULT NULL::text, p_father_name_en text DEFAULT NULL::text, p_father_name_ur text DEFAULT NULL::text, p_religion text DEFAULT NULL::text, p_nationality text DEFAULT 'PK'::text, p_b_form_no text DEFAULT NULL::text, p_blood_group text DEFAULT NULL::text, p_section_id uuid DEFAULT NULL::uuid, p_guardian_relationship public.guardian_relationship DEFAULT NULL::public.guardian_relationship)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_offer             public.admission_offer%rowtype;
  v_application       public.admission_application%rowtype;
  v_enquiry           public.admission_enquiry%rowtype;
  v_existing_enrolment public.enrolment%rowtype;
  v_payment           public.admission_fee_payment%rowtype;
  v_waiver            public.admission_fee_waiver%rowtype;
  v_section_id        uuid;
  v_guardian_id       uuid;
  v_admission_head_id uuid;
  v_reconciled_paisa  bigint;
  v_provisional_paisa bigint;
  v_required_paisa    bigint;
  v_gr                text;
  v_student_id        uuid;
  v_enrolment_id       uuid;
  v_normalized_bform  text;
  v_existing_bform    record;
  v_father_name       text := nullif(btrim(coalesce(p_father_name_en, '')), '');
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'accountant', 'admissions_officer') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_gender is null then
    raise exception 'GENDER_REQUIRED' using errcode = '23514';
  end if;
  if (p_payment_id is null) = (p_waiver_id is null) then
    raise exception 'PAYMENT_OR_WAIVER_REQUIRED' using errcode = '23514';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('enrol-from-offer:' || p_offer_id::text, 0));

  -- AC5: the same payment/waiver submitted twice is a no-op replay, not
  -- a second student.
  select * into v_existing_enrolment from public.enrolment where admission_offer_id = p_offer_id;
  if found then
    return jsonb_build_object(
      'student_id', v_existing_enrolment.student_id,
      'enrolment_id', v_existing_enrolment.id,
      'gr_number', (select gr_number from public.student where id = v_existing_enrolment.student_id),
      'is_replay', true
    );
  end if;

  select * into v_offer from public.admission_offer where id = p_offer_id and tenant_id = app.auth_tenant_id();
  if not found then
    raise exception 'OFFER_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_offer.status <> 'accepted' then
    raise exception 'OFFER_NOT_ACCEPTED' using errcode = '55000';
  end if;
  select * into v_application from public.admission_application where id = v_offer.application_id;
  perform app.fn_assert_campus_access(v_application.campus_id);
  select * into v_enquiry from public.admission_enquiry where id = v_application.enquiry_id;

  -- Audit ACAD-14: the desk says who the parent on the enquiry is. When that parent is the father,
  -- his name is the student's father's name: it used to be left empty and typed again later.
  if v_father_name is null and p_guardian_relationship = 'father' then
    v_father_name := nullif(btrim(coalesce(v_enquiry.parent_name, '')), '');
  end if;

  v_section_id := coalesce(v_offer.section_id, p_section_id);
  if v_section_id is null then
    raise exception 'SECTION_REQUIRED' using errcode = '23514';
  end if;

  v_required_paisa := round(v_offer.admission_fee_amount * 100)::bigint;

  if p_waiver_id is not null then
    select * into v_waiver from public.admission_fee_waiver
     where id = p_waiver_id and offer_id = p_offer_id and tenant_id = app.auth_tenant_id();
    if not found then
      raise exception 'WAIVER_NOT_FOUND' using errcode = 'P0002';
    end if;
    if v_waiver.consumed_by_enrolment_id is not null then
      raise exception 'WAIVER_ALREADY_CONSUMED' using errcode = '55000';
    end if;
  else
    select * into v_payment from public.admission_fee_payment
     where id = p_payment_id and offer_id = p_offer_id and tenant_id = app.auth_tenant_id();
    if not found then
      raise exception 'PAYMENT_NOT_FOUND' using errcode = 'P0002';
    end if;
    if v_payment.consumed_by_enrolment_id is not null then
      raise exception 'PAYMENT_ALREADY_CONSUMED' using errcode = '55000';
    end if;

    select coalesce(sum(amount_paisa) filter (where status = 'reconciled'), 0),
           coalesce(sum(amount_paisa) filter (where status = 'provisional'), 0)
      into v_reconciled_paisa, v_provisional_paisa
      from public.admission_fee_payment
     where offer_id = p_offer_id;

    if v_reconciled_paisa < v_required_paisa then
      if v_reconciled_paisa + v_provisional_paisa >= v_required_paisa then
        -- AC3: enough money exists, some of it just hasn't cleared the
        -- bank statement yet. The expiry clock was already paused back
        -- when record_admission_fee_payment() recorded that provisional
        -- payment (pausing here, in the same call as this raise, would
        -- be rolled back along with everything else this call did).
        raise exception 'PAYMENT_NOT_RECONCILED' using errcode = '55000';
      end if;
      raise exception using
        message = 'OUTSTANDING_BALANCE:' || to_char(round((v_required_paisa - v_reconciled_paisa - v_provisional_paisa) / 100.0)::bigint, 'FM999,999,999'),
        errcode = '55000';
    end if;
  end if;

  -- AC1/AC4 gate satisfied — allocate the GR number and create the
  -- student/enrolment/ledger rows atomically. Not calling
  -- create_student()/enrol_student() directly: create_student()'s role
  -- check excludes 'accountant', a caller this FR must allow.
  if p_b_form_no is not null and btrim(p_b_form_no) <> '' then
    v_normalized_bform := regexp_replace(p_b_form_no, '[^0-9]', '', 'g');
    if length(v_normalized_bform) <> 13 then
      raise exception 'BFORM_INVALID_FORMAT' using errcode = '23514';
    end if;
    v_normalized_bform := substr(v_normalized_bform, 1, 5) || '-' || substr(v_normalized_bform, 6, 7) || '-' || substr(v_normalized_bform, 13, 1);
    select id, gr_number into v_existing_bform from public.student
     where tenant_id = app.auth_tenant_id() and b_form_no = v_normalized_bform limit 1;
    if found then
      raise exception 'BFORM_DUPLICATE' using errcode = '23505',
        detail = format('existing_gr=%s existing_student_id=%s', v_existing_bform.gr_number, v_existing_bform.id);
    end if;
  end if;

  v_gr := app.fn_allocate_gr_number(v_application.campus_id);

  insert into public.student (
    tenant_id, campus_id, gr_number, name_en, name_ur, father_name_en, father_name_ur,
    dob, gender, religion, nationality, b_form_no, blood_group
  ) values (
    app.auth_tenant_id(), v_application.campus_id, v_gr, v_enquiry.child_name, coalesce(p_name_ur, v_enquiry.child_name_ur),
    v_father_name, p_father_name_ur, v_enquiry.dob, p_gender, p_religion, coalesce(p_nationality, 'PK'),
    v_normalized_bform, p_blood_group
  )
  returning id into v_student_id;

  insert into public.gr_ledger (campus_id, gr_number, student_id, allocated_by)
  values (v_application.campus_id, v_gr, v_student_id, auth.uid());

  -- Audit BUG-10: the parent's name and phone taken at the enquiry or walk-in desk became the
  -- student's primary guardian nowhere, so the profile said "No guardians linked yet". Link the
  -- existing guardian with that phone in this school, or create one.
  if v_enquiry.phone_e164 ~ '^\+92[0-9]{10}$' and nullif(btrim(v_enquiry.parent_name), '') is not null then
    select id into v_guardian_id from public.guardian
     where tenant_id = app.auth_tenant_id() and phone_e164 = v_enquiry.phone_e164
       and lower(btrim(name_en)) = lower(btrim(v_enquiry.parent_name))
     order by created_at limit 1;
    if v_guardian_id is null then
      insert into public.guardian (tenant_id, name_en, phone_e164, cnic)
      values (app.auth_tenant_id(), btrim(v_enquiry.parent_name), v_enquiry.phone_e164,
              case when v_enquiry.parent_cnic is not null and not exists (
                     select 1 from public.guardian g where g.tenant_id = app.auth_tenant_id() and g.cnic = v_enquiry.parent_cnic)
                   then v_enquiry.parent_cnic end)
      returning id into v_guardian_id;
    end if;
    insert into public.student_guardian (tenant_id, student_id, guardian_id, relationship, is_primary, receives_billing, receives_academic)
    values (app.auth_tenant_id(), v_student_id, v_guardian_id,
            coalesce(p_guardian_relationship,
                     case when v_father_name is not null and lower(v_father_name) = lower(btrim(v_enquiry.parent_name))
                          then 'father' else 'other' end::public.guardian_relationship),
            true, true, true)
    on conflict do nothing;
  end if;

  insert into public.enrolment (
    tenant_id, campus_id, session_id, student_id, class_level_id, section_id,
    admission_offer_id, admission_fee_payment_id, admission_fee_waiver_id
  ) values (
    app.auth_tenant_id(), v_application.campus_id, v_application.session_id, v_student_id, v_offer.class_level_id, v_section_id,
    p_offer_id, p_payment_id, p_waiver_id
  )
  returning id into v_enrolment_id;

  insert into public.section_membership_history (enrolment_id, section_id, from_date, moved_by, reason)
  values (v_enrolment_id, v_section_id, current_date, auth.uid(), 'admission enrolment');

  if p_payment_id is not null then
    update public.admission_fee_payment set consumed_by_enrolment_id = v_enrolment_id where id = p_payment_id;

    -- Raw insert, not post_ledger_entry(): that function's own role
    -- check ('super_admin','owner','accountant') would reject an
    -- admissions_officer, who this FR explicitly allows to run the gate.
    -- Audit BUG-11: the payment used to be posted with no matching charge, leaving every newly
    -- admitted student with a credit balance equal to the admission fee. Post the charge first.
    select id into v_admission_head_id from public.fee_head
     where tenant_id = app.auth_tenant_id() and lower(code) = 'admission' limit 1;
    if v_admission_head_id is null then
      insert into public.fee_head (tenant_id, code, name_en, name_ur, is_refundable, default_frequency, created_by)
      values (app.auth_tenant_id(), 'ADMISSION', 'Admission Fee', 'داخلہ فیس', false, 'one_time', auth.uid())
      returning id into v_admission_head_id;
    end if;
    insert into public.fee_ledger (
      tenant_id, campus_id, enrolment_id, session_id, entry_type, fee_head_id, amount_paisa, direction,
      value_date, source_type, source_id, reason, created_by
    ) values (
      app.auth_tenant_id(), v_application.campus_id, v_enrolment_id, v_application.session_id, 'charge', v_admission_head_id, v_required_paisa, 'debit',
      current_date, 'admission_offer', p_offer_id, 'Admission fee', auth.uid()
    );
    insert into public.fee_ledger (
      tenant_id, campus_id, enrolment_id, session_id, entry_type, amount_paisa, direction,
      value_date, source_type, source_id, created_by
    ) values (
      app.auth_tenant_id(), v_application.campus_id, v_enrolment_id, v_application.session_id, 'payment', v_required_paisa, 'credit',
      current_date, 'admission_fee_payment', p_payment_id, auth.uid()
    );
  else
    update public.admission_fee_waiver set consumed_by_enrolment_id = v_enrolment_id where id = p_waiver_id;
  end if;

  update public.admission_application set status = 'enrolled' where id = v_application.id;
  update public.admission_offer set expiry_paused_at = null, expiry_pause_reason = null where id = p_offer_id and expiry_paused_at is not null;

  return jsonb_build_object('student_id', v_student_id, 'enrolment_id', v_enrolment_id, 'gr_number', v_gr, 'is_replay', false);
end;
$$;

revoke execute on function public.fn_enrol_from_offer(uuid, public.gender, uuid, uuid, text, text, text, text, text, text, text, uuid, public.guardian_relationship) from public, anon;
grant execute on function public.fn_enrol_from_offer(uuid, public.gender, uuid, uuid, text, text, text, text, text, text, text, uuid, public.guardian_relationship) to authenticated;

-- ── ACAD-14: the Walk-in Desk records what it saw ────────────────────────────────────────────
-- New optional arguments, all last: who the parent is, which documents the officer saw, and the
-- date the family promised to bring the rest by (14 days when not given, 30 at most, as for any
-- promised document).
drop function if exists public.fn_quick_admission(uuid, uuid, text, date, public.gender, uuid, uuid, text, text, numeric, text, text, text, text);
CREATE OR REPLACE FUNCTION public.fn_quick_admission(p_campus_id uuid, p_session_id uuid, p_child_name text, p_dob date, p_gender gender, p_class_level_id uuid, p_section_id uuid, p_parent_name text, p_phone text, p_admission_fee numeric DEFAULT 0, p_payment_mode text DEFAULT 'cash'::text, p_payment_reference text DEFAULT NULL::text, p_b_form_no text DEFAULT NULL::text, p_father_name_en text DEFAULT NULL::text, p_guardian_relationship public.guardian_relationship DEFAULT NULL::public.guardian_relationship, p_documents_seen public.document_type[] DEFAULT NULL::public.document_type[], p_documents_due date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_tenant_id        uuid := app.auth_tenant_id();
  v_receipt_no       text;
  v_enquiry_id       uuid;
  v_app_id           uuid;
  v_offer_id         uuid;
  v_payment_id       uuid;
  v_waiver_id        uuid;
  v_enrol_result     jsonb;
  v_ordinal          smallint;
  v_phone            text;
  v_fee_amount       numeric := coalesce(p_admission_fee, 0);
  v_fee_paisa        bigint;
  v_due              date := coalesce(p_documents_due, current_date + 14);
  v_promised         int;
begin
  if app.auth_role() not in ('super_admin', 'owner', 'principal', 'admissions_officer') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  perform app.fn_assert_campus_access(p_campus_id);

  if p_child_name is null or btrim(p_child_name) = '' then
    raise exception 'CHILD_NAME_REQUIRED' using errcode = '23514';
  end if;
  if p_dob is null then
    raise exception 'DOB_REQUIRED' using errcode = '23514';
  end if;
  if p_gender is null then
    raise exception 'GENDER_REQUIRED' using errcode = '23514';
  end if;
  if p_class_level_id is null then
    raise exception 'CLASS_REQUIRED' using errcode = '23514';
  end if;
  if p_section_id is null then
    raise exception 'SECTION_REQUIRED' using errcode = '23514';
  end if;

  -- Verify class level and section match
  select ordinal into v_ordinal from public.class_level where id = p_class_level_id and tenant_id = v_tenant_id;
  if not found then
    raise exception 'CLASS_NOT_FOUND' using errcode = 'P0002';
  end if;

  if not exists (select 1 from public.class_section where id = p_section_id and class_level_id = p_class_level_id and tenant_id = v_tenant_id) then
    raise exception 'SECTION_NOT_IN_CLASS' using errcode = '23514';
  end if;

  -- Phone normalization
  v_phone := public.normalize_pk_phone(p_phone);
  if v_phone is null then
    v_phone := coalesce(p_phone, '03000000000');
  end if;

  -- 1. Create Enquiry
  insert into public.admission_enquiry (
    tenant_id, campus_id, session_id, child_name, dob, class_applied_id,
    parent_name, phone_e164, whatsapp_opt_in, source, assigned_to, status
  ) values (
    v_tenant_id, p_campus_id, p_session_id, p_child_name, p_dob, p_class_level_id,
    p_parent_name, v_phone, false, 'walk_in', auth.uid(), 'open'
  )
  returning id into v_enquiry_id;

  -- 2. Convert to Application via official fn_submit_application
  v_app_id := public.fn_submit_application(v_enquiry_id);

  -- 3. Record what the desk actually saw (audit ACAD-14). Every mandatory document used to be
  -- written down as "verified" whether or not anyone had looked at it. A document the officer
  -- ticked as seen is verified by that officer; a mandatory one that was not seen is recorded as
  -- promised by a date, and the usual follow-up call is put in the diary for that date.
  if v_due < current_date or v_due > current_date + 30 then
    raise exception 'DOCUMENTS_DUE_OUT_OF_RANGE' using errcode = '23514';
  end if;

  insert into public.admission_document_submission (
    tenant_id, campus_id, application_id, doc_type, status, uploaded_count, promised_deadline, updated_by, updated_at
  )
  select
    v_tenant_id,
    p_campus_id,
    v_app_id,
    d.doc_type,
    case when d.seen then 'verified' else 'promised' end::public.doc_status,
    case when d.seen then d.min_count else 0 end,
    case when d.seen then null else v_due end,
    auth.uid(),
    now()
  from (
    select (item ->> 'doc_type')::public.document_type as doc_type,
           coalesce((item ->> 'is_mandatory')::boolean, false) as is_mandatory,
           coalesce((item ->> 'min_count')::smallint, 1::smallint) as min_count,
           (item ->> 'doc_type')::public.document_type = any (coalesce(p_documents_seen, '{}'::public.document_type[])) as seen
      from jsonb_array_elements((select checklist_snapshot from public.admission_application where id = v_app_id)) item
  ) d
  where d.seen or d.is_mandatory
  on conflict (application_id, doc_type) do update
    set status = excluded.status, uploaded_count = excluded.uploaded_count, promised_deadline = excluded.promised_deadline,
        updated_by = auth.uid(), updated_at = now();

  select count(*) into v_promised from public.admission_document_submission
   where application_id = v_app_id and status = 'promised';
  if v_promised > 0 then
    perform public.create_followup(v_enquiry_id, (v_due::timestamp + interval '9 hours') at time zone 'Asia/Karachi',
                                   'call'::public.followup_channel, auth.uid());
  end if;

  -- 4. Create Offer directly accepted
  insert into public.admission_offer (
    tenant_id, application_id, class_level_id, section_id, admission_fee_amount,
    issued_by, status, expires_at, responded_at
  ) values (
    v_tenant_id, v_app_id, p_class_level_id, p_section_id, v_fee_amount,
    auth.uid(), 'accepted', now() + interval '30 days', now()
  )
  returning id into v_offer_id;

  update public.admission_application set status = 'accepted' where id = v_app_id;

  -- 5. Payment or Waiver
  v_fee_paisa := round(v_fee_amount * 100)::bigint;

  -- Audit: the app used to invent a receipt number from the clock (REC-2026-857069). A receipt
  -- without a reference from the payer gets the campus's next gapless receipt number.
  if v_fee_amount > 0 then
    v_receipt_no := app.fn_next_receipt_no(v_tenant_id, p_campus_id, p_session_id);
    insert into public.admission_fee_payment (
      tenant_id, campus_id, offer_id, amount_paisa, mode, reference_no, receipt_no,
      recorded_by, status, reconciled_at, reconciled_by
    ) values (
      v_tenant_id, p_campus_id, v_offer_id, v_fee_paisa, p_payment_mode::public.fee_payment_mode,
      coalesce(nullif(btrim(p_payment_reference), ''), v_receipt_no), v_receipt_no,
      auth.uid(), 'reconciled', now(), auth.uid()
    )
    returning id into v_payment_id;
  else
    insert into public.admission_fee_waiver (
      tenant_id, campus_id, offer_id, reason, approved_by
    ) values (
      v_tenant_id, p_campus_id, v_offer_id, 'Walk-in direct admission zero fee waiver', auth.uid()
    )
    returning id into v_waiver_id;
  end if;

  -- 6. Enrol student using standard fn_enrol_from_offer
  v_enrol_result := public.fn_enrol_from_offer(
    v_offer_id,
    p_gender,
    p_payment_id => v_payment_id,
    p_waiver_id => v_waiver_id,
    p_father_name_en => p_father_name_en,
    p_b_form_no => p_b_form_no,
    p_section_id => p_section_id,
    p_guardian_relationship => p_guardian_relationship
  );

  return jsonb_build_object(
    'student_id', v_enrol_result ->> 'student_id',
    'enrolment_id', v_enrol_result ->> 'enrolment_id',
    'gr_number', v_enrol_result ->> 'gr_number',
    'receipt_no', case when v_fee_amount > 0 then v_receipt_no end,
    'application_id', v_app_id,
    'enquiry_id', v_enquiry_id,
    'offer_id', v_offer_id,
    'documents_promised', v_promised,
    'documents_due', case when v_promised > 0 then v_due end
  );
end;
$$;

revoke execute on function public.fn_quick_admission(uuid, uuid, text, date, public.gender, uuid, uuid, text, text, numeric, text, text, text, text, public.guardian_relationship, public.document_type[], date) from public, anon;
grant execute on function public.fn_quick_admission(uuid, uuid, text, date, public.gender, uuid, uuid, text, text, numeric, text, text, text, text, public.guardian_relationship, public.document_type[], date) to authenticated;
