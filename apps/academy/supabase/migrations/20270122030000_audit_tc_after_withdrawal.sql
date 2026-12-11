-- ============================================================================
-- Transfer certificates for students who were withdrawn first, and for
-- students with more than one active enrolment.
--
-- Found while linking the student page to the certificate screen (audit UX-03).
--
-- 1. A withdrawn student could not be given a Transfer Certificate.
--    Students, Withdraw sets the enrolment to 'left'. The student's page then
--    says "Issue the transfer certificate", but issue_transfer_certificate()
--    refused every enrolment that was not 'active', and the screen did not list
--    the student at all. The usual order in a school office (the child stops
--    coming, the office withdraws them, the parent collects the certificate
--    later) had no way through.
--
--    Now the certificate can be issued on the last class of a student who was
--    withdrawn. It carries the leaving date the withdrawal recorded, whatever
--    date is passed in, and the withdrawal itself is left untouched: the
--    enrolment stays 'left'. The dues gate, the one-original rule, the role
--    and campus checks and the serial register are the same as for an
--    enrolled student.
--
-- 2. A promoted student kept a place on a class list after the certificate.
--    After promotion a student has two active enrolments (audit ACAD-01). The
--    certificate closed only the one it was issued on, so the other one became
--    the student's "current" class: last year's section after the session
--    switch, or next year's section before it. Issuing now closes the others
--    as a withdrawal does.
--
-- 3. Cancelling or voiding a certificate puts back exactly what issuing it
--    changed: a student who was enrolled is enrolled again, with the rows the
--    certificate closed; a student who was withdrawn stays withdrawn.
-- ============================================================================

-- The class a withdrawn student left from. The certificate screen lists it and
-- issue_transfer_certificate() accepts no other row, so the two cannot disagree.
create or replace function app.fn_withdrawn_enrolment_id(p_student_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select x.id
    from public.enrolment x
    join public.academic_session xs on xs.id = x.session_id
    join public.student s on s.id = x.student_id
   where x.student_id = p_student_id
     and x.tenant_id = (select app.auth_tenant_id())
     and x.status = 'left'
     and x.left_on is not null
     and x.deleted_at is null
     and s.status = 'left'
     and s.deleted_at is null
   order by (x.left_on between xs.starts_on and xs.ends_on) desc,
            xs.starts_on desc, x.joined_on desc, x.created_at desc, x.id desc
   limit 1;
$$;

comment on function app.fn_withdrawn_enrolment_id(uuid) is
  'For a student whose status is left: the enrolment they were withdrawn from (the row whose school year holds the leaving date, else the latest year). Null for anybody else. A Transfer Certificate after a withdrawal is issued on this row and no other.';

revoke execute on function app.fn_withdrawn_enrolment_id(uuid) from public, anon;
grant execute on function app.fn_withdrawn_enrolment_id(uuid) to authenticated, service_role;

-- The same answer as a filter the app can put on an enrolment query:
--   supabase.from('enrolment').select(...).eq('is_withdrawn_from', true)
create or replace function public.is_withdrawn_from(public.enrolment)
returns boolean
language sql
stable
set search_path = ''
as $$
  select $1.status = 'left'::public.enrolment_status
     and $1.deleted_at is null
     and $1.id = app.fn_withdrawn_enrolment_id($1.student_id);
$$;

comment on function public.is_withdrawn_from(public.enrolment) is
  'Computed column: true for the enrolment a withdrawn student left from (see app.fn_withdrawn_enrolment_id). The Transfer Certificate screen lists these beside the students who are enrolled.';

revoke all on function public.is_withdrawn_from(public.enrolment) from public, anon;
grant execute on function public.is_withdrawn_from(public.enrolment) to authenticated, service_role;

-- What cancelling a Transfer Certificate does to the enrolment, in one place
-- for revoke_certificate() and void_certificate_issue(). Called only from
-- those two, which have already checked who is asking and for which school.
create or replace function app.fn_undo_transfer_certificate(p_issue_id uuid, p_enrolment_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_e record;
begin
  select e.student_id, e.status::text as status, e.left_on,
         (s.status in ('active', 'on_leave')) as on_roll
    into v_e
    from public.enrolment e
    join public.student s on s.id = e.student_id
   where e.id = p_enrolment_id
     and e.tc_certificate_issue_id = p_issue_id
   for update of e;
  if not found then
    return;
  end if;

  if v_e.status = 'transferred' and v_e.on_roll then
    -- The certificate is what took the student off the roll. The rows it closed
    -- with them carry the same leaving date (or their own joining date when
    -- that is later).
    update public.enrolment o
       set status = 'active',
           left_on = null
     where o.student_id = v_e.student_id
       and o.id <> p_enrolment_id
       and o.status = 'left'
       and o.deleted_at is null
       and o.tc_certificate_issue_id is null
       and o.left_on = greatest(v_e.left_on, o.joined_on);

    update public.enrolment
       set status = 'active',
           left_on = null,
           tc_issued_at = null,
           tc_certificate_issue_id = null
     where id = p_enrolment_id;
  elsif v_e.status = 'transferred' then
    -- Issued while enrolled, and the student has been withdrawn or struck off
    -- since. Cancelling the certificate does not undo that: the row is closed
    -- as a withdrawal would have closed it, on the same leaving date.
    update public.enrolment
       set status = 'left',
           tc_issued_at = null,
           tc_certificate_issue_id = null
     where id = p_enrolment_id;
  else
    -- Issued after a withdrawal: the withdrawal stands, only the certificate goes.
    update public.enrolment
       set tc_issued_at = null,
           tc_certificate_issue_id = null
     where id = p_enrolment_id;
  end if;
end;
$$;

comment on function app.fn_undo_transfer_certificate(uuid, uuid) is
  'Puts an enrolment back as it was before its Transfer Certificate: enrolled again (with the other rows the certificate closed) when the certificate took the student off the roll and the student is still on it, otherwise left as withdrawn. Internal to revoke_certificate() and void_certificate_issue().';

revoke execute on function app.fn_undo_transfer_certificate(uuid, uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.issue_transfer_certificate(p_enrolment_id uuid, p_leaving_date date, p_reason text DEFAULT NULL::text, p_conduct text DEFAULT NULL::text, p_board_code text DEFAULT NULL::text, p_language certificate_language DEFAULT 'en'::certificate_language, p_override_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id   uuid := app.auth_tenant_id();
  v_role        text := app.auth_role();
  v_uid         uuid := (select auth.uid());
  v_e           record;
  v_existing    record;
  v_template    public.certificate_template%rowtype;
  v_template_id uuid;
  v_signatory   text;
  v_identity    jsonb;
  v_identity_id uuid;
  v_seal        jsonb;
  v_issued_on   date := current_date;
  v_values      jsonb;
  v_snapshot    jsonb;
  v_serial      text;
  v_pdf_path    text;
  v_issue_id    uuid;
  v_unpaid_count int := 0;
  v_unpaid_paisa bigint := 0;
  v_dues_cleared boolean := true;
  v_override_by uuid := null;
  v_override_at timestamptz := null;
  v_clean_override text := null;
  v_withdrawn   boolean := false;
  v_leaving     date;
begin
  if v_role not in ('super_admin', 'owner', 'principal', 'admissions_officer') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select e.tenant_id, e.campus_id, e.session_id, e.student_id,
         e.status::text as enrolment_status, e.joined_on, e.left_on, e.deleted_at,
         s.status::text as student_status,
         s.name_en, s.name_ur, s.father_name_en, s.father_name_ur, s.gr_number,
         s.dob, s.gender::text as gender, s.religion, s.b_form_no,
         s.deleted_at as student_deleted_at,
         cl.name_en as class_name,
         cs.name as section_name,
         sess.name as session_name,
         c.name as campus_name, c.name_ur as campus_name_ur, c.code as campus_code, c.city as campus_city,
         t.name as tenant_name, t.name_ur as tenant_name_ur
    into v_e
    from public.enrolment e
    join public.student s on s.id = e.student_id
    join public.class_level cl on cl.id = e.class_level_id
    join public.class_section cs on cs.id = e.section_id
    join public.academic_session sess on sess.id = e.session_id
    join public.campus c on c.id = e.campus_id
    join public.tenant t on t.id = e.tenant_id
   where e.id = p_enrolment_id
     and e.tenant_id = v_tenant_id
   for update of e;

  if not found or v_e.deleted_at is not null or v_e.student_deleted_at is not null then
    raise exception 'ENROLMENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_role not in ('super_admin', 'owner') and not (v_e.campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select ci.id, ci.serial_no, ci.issued_at
    into v_existing
    from public.certificate_issue ci
   where ci.enrolment_id = p_enrolment_id
     and ci.certificate_type = 'transfer'
     and ci.status = 'issued'
   limit 1;
  if found then
    raise exception 'TC_ALREADY_ISSUED: %', v_existing.serial_no
      using errcode = '23505',
            detail = format('issue_id=%s serial_no=%s issued_at=%s',
                            v_existing.id, v_existing.serial_no, v_existing.issued_at),
            hint = 'Use Duplicate instead of issuing a second original.';
  end if;

  -- A student who was withdrawn first (Students, Withdraw) and asks for the
  -- certificate afterwards. It is issued on the class they left from and it
  -- carries the leaving date the withdrawal recorded. A withdrawal closes every
  -- active row the student has (a promoted student has two), so the class they
  -- left from is the row whose school year holds the leaving date, and failing
  -- that the latest year. A 'left' row of anybody else (an older year, or a row
  -- whose student is back on the roll) is refused as before.
  v_withdrawn := v_e.enrolment_status = 'left'
    and v_e.student_status = 'left'
    and v_e.left_on is not null
    and p_enrolment_id = app.fn_withdrawn_enrolment_id(v_e.student_id);

  if v_e.enrolment_status <> 'active' and not v_withdrawn then
    raise exception 'ENROLMENT_NOT_ACTIVE'
      using errcode = '55000',
            detail = format('enrolment_status=%s student_status=%s', v_e.enrolment_status, v_e.student_status),
            hint = 'A Transfer Certificate is issued for a student who is enrolled, or for the last class of a student who was withdrawn.';
  end if;

  v_leaving := case when v_withdrawn then v_e.left_on else p_leaving_date end;

  if v_leaving is null or v_leaving < v_e.joined_on then
    raise exception 'LEAVING_DATE_BEFORE_ADMISSION'
      using errcode = '23514',
            detail = format('leaving_date=%s joined_on=%s', v_leaving, v_e.joined_on),
            hint = 'The leaving date cannot precede the date of admission.';
  end if;

  -- FR-T04: Dues clearance gate
  select count(*), coalesce(sum(greatest(fc.net_paisa - fc.arrears_paisa - coalesce((select sum(a.amount_paisa) from public.fee_payment_allocation a where a.challan_id = fc.id), 0), 0)), 0)
    into v_unpaid_count, v_unpaid_paisa
    from public.fee_challan fc
    join public.enrolment e on e.id = fc.enrolment_id
   where e.student_id = v_e.student_id
     and fc.tenant_id = v_tenant_id
     and fc.status in ('unpaid', 'part_paid')
     and fc.deleted_at is null;

  if v_unpaid_count > 0 then
    if p_override_reason is null or length(btrim(p_override_reason)) < 20 then
      raise exception 'UNPAID_DUES_OUTSTANDING'
        using errcode = '55000',
              detail = format('unpaid_challans=%s outstanding_amount=%s', v_unpaid_count, (v_unpaid_paisa / 100.0)),
              hint = 'Outstanding dues must be cleared before issuing a Transfer Certificate, or an override reason of at least 20 characters must be provided.';
    else
      v_override_by := v_uid;
      v_override_at := clock_timestamp();
      v_clean_override := btrim(p_override_reason);
      v_dues_cleared := false;
    end if;
  else
    v_dues_cleared := true;
  end if;

  v_template_id := public.resolve_certificate_template(
    v_e.campus_id, 'transfer'::public.certificate_type, p_board_code, p_language);
  if v_template_id is null then
    raise exception 'TEMPLATE_NOT_FOUND'
      using errcode = 'P0002',
            detail = format('campus_id=%s board_code=%s language=%s', v_e.campus_id, p_board_code, p_language),
            hint = 'Activate a Transfer Certificate template for this campus, board and language first.';
  end if;
  select * into v_template from public.certificate_template where id = v_template_id;

  select au.full_name into v_signatory
    from public.app_user au where au.user_id = v_uid;

  v_identity := public.resolve_signing_identity(v_e.campus_id);
  v_identity_id := (v_identity ->> 'signing_identity_id')::uuid;

  v_values := jsonb_build_object(
    'school.name_en',              v_e.tenant_name,
    'school.name_ur',              v_e.tenant_name_ur,
    'campus.name',                 v_e.campus_name,
    'campus.code',                 v_e.campus_code,
    'issue.date',                  to_char(v_issued_on, 'DD-MM-YYYY'),
    'issue.place',                 v_e.campus_city,
    'student.name_en',             v_e.name_en,
    'student.name_ur',             v_e.name_ur,
    'student.father_name_en',      v_e.father_name_en,
    'student.father_name_ur',      v_e.father_name_ur,
    'student.gr_number',           v_e.gr_number,
    'student.dob',                 to_char(v_e.dob, 'DD-MM-YYYY'),
    'student.dob_words',           public.dob_to_words(v_e.dob, v_template.language::text),
    'student.gender',              initcap(v_e.gender),
    'student.religion',            v_e.religion,
    'student.b_form_no',           v_e.b_form_no,
    'enrolment.class_name',        v_e.class_name,
    'enrolment.section_name',      v_e.section_name,
    'enrolment.session_name',      v_e.session_name,
    'enrolment.joined_on',         to_char(v_e.joined_on, 'DD-MM-YYYY'),
    'enrolment.left_on',           to_char(v_leaving, 'DD-MM-YYYY'),
    'transfer.reason',             p_reason,
    'transfer.last_class_studied', v_e.class_name,
    'transfer.conduct',            p_conduct,
    'transfer.dues_cleared',       case when v_dues_cleared then 'Yes' when v_clean_override is not null then 'Overridden' else 'No' end,
    'transfer.override_reason',    v_clean_override,
    'transfer.remarks',            null,
    'signatory.name',              coalesce(v_identity ->> 'holder_name', nullif(v_signatory, '')),
    'signatory.designation',       coalesce(v_identity ->> 'designation', initcap(replace(v_role, '_', ' ')))
  );

  v_serial := public.allocate_certificate_serial(
    v_e.campus_id, 'transfer'::public.certificate_type, v_e.session_id);
  v_values := v_values || jsonb_build_object('issue.serial_no', v_serial);

  v_pdf_path := v_e.tenant_id::text || '/' || v_e.campus_id::text || '/transfer/'
                || replace(v_serial, '/', '-') || '.pdf';

  v_seal := case when v_identity is null then null else
    v_identity || jsonb_build_object(
      'signature_anchor_x_mm', v_template.signature_anchor_x_mm::float8,
      'signature_anchor_y_mm', v_template.signature_anchor_y_mm::float8,
      'signature_width_mm',    v_template.signature_width_mm::float8,
      'stamp_anchor_x_mm',     v_template.stamp_anchor_x_mm::float8,
      'stamp_anchor_y_mm',     v_template.stamp_anchor_y_mm::float8,
      'stamp_width_mm',        v_template.stamp_width_mm::float8,
      'stamp_opacity',         v_template.stamp_opacity::float8
    )
  end;

  v_snapshot := jsonb_build_object(
    'template', jsonb_build_object(
      'id',               v_template.id,
      'certificate_type', v_template.certificate_type,
      'board_code',       v_template.board_code,
      'language',         v_template.language,
      'version',          v_template.version,
      'status',           'issued',
      'title',            v_template.title,
      'body_html',        v_template.body_html,
      'page_size',        v_template.page_size
    ),
    'tenant', jsonb_build_object('name', v_e.tenant_name, 'name_ur', v_e.tenant_name_ur),
    'campus', jsonb_build_object('name', v_e.campus_name, 'name_ur', v_e.campus_name_ur,
                                 'code', v_e.campus_code, 'city', v_e.campus_city),
    'letterhead_storage_path',
      (public.resolve_branding(v_e.campus_id, 'letterhead'::public.branding_asset_type)) ->> 'storage_path',
    'logo_storage_path',
      (public.resolve_branding(v_e.campus_id, 'logo'::public.branding_asset_type)) ->> 'storage_path',
    'seal', v_seal,
    'values', v_values
  );

  insert into public.certificate_issue (
    tenant_id, campus_id, student_id, enrolment_id, session_id, certificate_type,
    serial_no, template_id, template_version, language, pdf_path, payload_snapshot, issued_by,
    signing_identity_id, override_reason, override_by, override_at
  ) values (
    v_e.tenant_id, v_e.campus_id, v_e.student_id, p_enrolment_id, v_e.session_id, 'transfer',
    v_serial, v_template.id, v_template.version, v_template.language, v_pdf_path, v_snapshot, v_uid,
    v_identity_id, v_clean_override, v_override_by, v_override_at
  )
  returning id into v_issue_id;

  if v_withdrawn then
    -- The withdrawal already took the student off the roll and stays as it is.
    update public.enrolment
       set tc_issued_at = clock_timestamp(),
           tc_certificate_issue_id = v_issue_id
     where id = p_enrolment_id;
  else
    update public.enrolment
       set status = 'transferred',
           left_on = v_leaving,
           tc_issued_at = clock_timestamp(),
           tc_certificate_issue_id = v_issue_id
     where id = p_enrolment_id;

    -- A promoted student has a second active row (last year's, or next year's
    -- made ahead of the switch). Left active, it would put the student straight
    -- back on a class list. They are closed the way a withdrawal closes them.
    update public.enrolment
       set status = 'left',
           left_on = greatest(v_leaving, joined_on)
     where student_id = v_e.student_id
       and tenant_id = v_tenant_id
       and id <> p_enrolment_id
       and status = 'active'
       and deleted_at is null;
  end if;

  return jsonb_build_object(
    'issue_id',            v_issue_id,
    'serial_no',           v_serial,
    'pdf_path',            v_pdf_path,
    'certificate_type',    'transfer',
    'status',              'issued',
    'template_id',         v_template.id,
    'template_version',    v_template.version,
    'language',            v_template.language,
    'signing_identity_id', v_identity_id,
    'payload_snapshot',    v_snapshot,
    'override_reason',     v_clean_override,
    'dues_cleared',        v_dues_cleared,
    'leaving_date',        v_leaving,
    'after_withdrawal',    v_withdrawn
  );
end;
$function$;

create or replace function public.revoke_certificate(
  p_issue_id uuid,
  p_reason text,
  p_replacement_issue_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id   uuid := app.auth_tenant_id();
  v_role        text := app.auth_role();
  v_uid         uuid := (select auth.uid());
  v_issue       public.certificate_issue%rowtype;
  v_replacement public.certificate_issue%rowtype;
begin
  if v_role not in ('super_admin', 'owner', 'principal') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'REVOCATION_REASON_REQUIRED'
      using errcode = '23514',
            hint = 'A cancelled entry has to say why on the page beside it.';
  end if;

  -- SECURITY DEFINER bypasses RLS, so the tenant predicate is written out
  -- and the campus scope is checked explicitly (b16ba25's convention).
  select * into v_issue from public.certificate_issue
   where id = p_issue_id and tenant_id = v_tenant_id
   for update;
  if not found then
    raise exception 'CERTIFICATE_ISSUE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_role not in ('super_admin', 'owner') and not (v_issue.campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_issue.status <> 'issued' then
    raise exception 'CERTIFICATE_NOT_ISSUED'
      using errcode = '55000',
            detail = format('status=%s', v_issue.status),
            hint = 'Only a live certificate can be withdrawn; a voided or already-cancelled entry stays as it is.';
  end if;

  if p_replacement_issue_id is not null then
    select * into v_replacement from public.certificate_issue
     where id = p_replacement_issue_id and tenant_id = v_tenant_id;
    if not found
       or v_replacement.id = v_issue.id
       or v_replacement.campus_id <> v_issue.campus_id
       or v_replacement.student_id <> v_issue.student_id
       or v_replacement.certificate_type <> v_issue.certificate_type
       or v_replacement.status <> 'issued'
    then
      raise exception 'REPLACEMENT_INVALID'
        using errcode = '23514',
              detail = format('replacement_issue_id=%s', p_replacement_issue_id),
              hint = 'A replacement must be a live certificate of the same type, for the same student, at the same campus.';
    end if;
  end if;

  -- The serial is NOT touched, the counter is NOT rewound and nothing is
  -- renumbered. The entry stays in the run with a line through it.
  update public.certificate_issue
     set status = 'cancelled',
         revoked_at = clock_timestamp(),
         revoke_reason = p_reason,
         revoked_by = v_uid,
         replaced_by_issue_id = p_replacement_issue_id
   where id = p_issue_id;

  -- Issuing a TC is what took the child off the roster (FR-T03's AC1); a
  -- TC that should never have been issued should never have done that.
  if v_issue.certificate_type = 'transfer' and v_issue.enrolment_id is not null then
    perform app.fn_undo_transfer_certificate(p_issue_id, v_issue.enrolment_id);
  end if;

  return jsonb_build_object(
    'issue_id',             p_issue_id,
    'serial_no',            v_issue.serial_no,
    'serial_seq',           v_issue.serial_seq,
    'status',               'cancelled',
    'reason',               p_reason,
    'replaced_by_issue_id', p_replacement_issue_id
  );
end;
$$;

create or replace function public.void_certificate_issue(p_issue_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_id uuid := app.auth_tenant_id();
  v_role      text := app.auth_role();
  v_issue     public.certificate_issue%rowtype;
begin
  if v_role not in ('super_admin', 'owner', 'principal', 'admissions_officer') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_issue from public.certificate_issue
   where id = p_issue_id and tenant_id = v_tenant_id
   for update;
  if not found then
    raise exception 'CERTIFICATE_ISSUE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_role not in ('super_admin', 'owner') and not (v_issue.campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_issue.status <> 'issued' then
    raise exception 'CERTIFICATE_NOT_ISSUED'
      using errcode = '55000', detail = format('status=%s', v_issue.status);
  end if;

  update public.certificate_issue
     set status = 'void',
         revoked_at = clock_timestamp(),
         revoke_reason = p_reason,
         revoked_by = (select auth.uid())
   where id = p_issue_id;

  if v_issue.certificate_type = 'transfer' and v_issue.enrolment_id is not null then
    perform app.fn_undo_transfer_certificate(p_issue_id, v_issue.enrolment_id);
  end if;

  return jsonb_build_object('issue_id', p_issue_id, 'serial_no', v_issue.serial_no, 'status', 'void');
end;
$$;

revoke execute on function public.issue_transfer_certificate(uuid, date, text, text, text, public.certificate_language, text) from public, anon;
grant execute on function public.issue_transfer_certificate(uuid, date, text, text, text, public.certificate_language, text) to authenticated;
revoke execute on function public.revoke_certificate(uuid, text, uuid) from public, anon;
grant execute on function public.revoke_certificate(uuid, text, uuid) to authenticated;
revoke execute on function public.void_certificate_issue(uuid, text) from public, anon;
grant execute on function public.void_certificate_issue(uuid, text) to authenticated;
