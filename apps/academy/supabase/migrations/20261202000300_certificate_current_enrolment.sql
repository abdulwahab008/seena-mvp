-- A certificate printed the class, section and session of the student's latest enrolment. After the year-end promotion
-- run, that is next year's class in a session that has not started: a character or leaving certificate issued in
-- December said "Class 2, session 2027" for a child still in Class 1. Certificates now take the enrolment whose session
-- has started, and only fall back to a future one when there is nothing else (a student admitted straight into next
-- year).

CREATE OR REPLACE FUNCTION app.fn_issue_certificate_core(p_student_id uuid, p_enrolment_id uuid, p_type certificate_type, p_extra jsonb, p_board_code text, p_language certificate_language)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id   uuid := app.auth_tenant_id();
  v_role        text := app.auth_role();
  v_uid         uuid := (select auth.uid());
  v_s           record;
  v_e           record;
  v_session     record;
  v_span        jsonb;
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
begin
  select s.tenant_id, s.campus_id, s.deleted_at,
         s.name_en, s.name_ur, s.father_name_en, s.father_name_ur, s.gr_number,
         s.dob, s.gender::text as gender, s.religion, s.b_form_no,
         c.name as campus_name, c.name_ur as campus_name_ur, c.code as campus_code, c.city as campus_city,
         t.name as tenant_name, t.name_ur as tenant_name_ur
    into v_s
    from public.student s
    join public.campus c on c.id = s.campus_id
    join public.tenant t on t.id = s.tenant_id
   where s.id = p_student_id and s.tenant_id = v_tenant_id;
  if not found or v_s.deleted_at is not null then
    raise exception 'STUDENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_role not in ('super_admin', 'owner') and not (v_s.campus_id = any (app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select e.id, cl.name_en as class_name, cs.name as section_name, sess.name as session_name
    into v_e
    from public.enrolment e
    join public.class_level cl on cl.id = e.class_level_id
    join public.class_section cs on cs.id = e.section_id
    join public.academic_session sess on sess.id = e.session_id
   where e.student_id = p_student_id and e.deleted_at is null
     and (p_enrolment_id is null or e.id = p_enrolment_id)
   order by (sess.starts_on <= current_date) desc, e.joined_on desc, sess.starts_on desc
   limit 1;

  select s2.id, s2.name into v_session
    from public.academic_session s2
   where s2.tenant_id = v_tenant_id and s2.is_current and (s2.campus_id = v_s.campus_id or s2.campus_id is null)
   order by (s2.campus_id is not null) desc limit 1;
  if not found then
    raise exception 'ACADEMIC_SESSION_NOT_FOUND' using errcode = 'P0002',
      hint = 'A certificate serial belongs to an academic session; the campus has no current one.';
  end if;

  v_template_id := public.resolve_certificate_template(v_s.campus_id, p_type, p_board_code, p_language);
  if v_template_id is null then
    raise exception 'TEMPLATE_NOT_FOUND' using errcode = 'P0002',
      detail = format('campus_id=%s type=%s board_code=%s language=%s', v_s.campus_id, p_type, p_board_code, p_language),
      hint = 'Activate a template of this certificate type for the campus, board and language first.';
  end if;
  select * into v_template from public.certificate_template where id = v_template_id;

  select au.full_name into v_signatory from public.app_user au where au.user_id = v_uid;
  v_identity := public.resolve_signing_identity(v_s.campus_id);
  v_identity_id := (v_identity ->> 'signing_identity_id')::uuid;
  v_span := public.student_attendance_span(p_student_id);

  v_values := jsonb_build_object(
    'school.name_en',            v_s.tenant_name,
    'school.name_ur',            v_s.tenant_name_ur,
    'campus.name',               v_s.campus_name,
    'campus.code',               v_s.campus_code,
    'issue.date',                to_char(v_issued_on, 'DD-MM-YYYY'),
    'issue.place',               v_s.campus_city,
    'student.name_en',           v_s.name_en,
    'student.name_ur',           v_s.name_ur,
    'student.father_name_en',    v_s.father_name_en,
    'student.father_name_ur',    v_s.father_name_ur,
    'student.gr_number',         v_s.gr_number,
    'student.dob',               to_char(v_s.dob, 'DD-MM-YYYY'),
    'student.dob_words',         public.dob_to_words(v_s.dob, v_template.language::text),
    'student.gender',            initcap(v_s.gender),
    'student.religion',          v_s.religion,
    'student.b_form_no',         v_s.b_form_no,
    'enrolment.class_name',      v_e.class_name,
    'enrolment.section_name',    v_e.section_name,
    'enrolment.session_name',    v_e.session_name,
    'enrolment.joined_on',       to_char((v_span ->> 'period_from')::date, 'DD-MM-YYYY'),
    'signatory.name',            coalesce(v_identity ->> 'holder_name', nullif(v_signatory, '')),
    'signatory.designation',     coalesce(v_identity ->> 'designation', initcap(replace(v_role, '_', ' ')))
  ) || coalesce(p_extra, '{}'::jsonb);

  v_serial := public.allocate_certificate_serial(v_s.campus_id, p_type, v_session.id);
  v_values := v_values || jsonb_build_object('issue.serial_no', v_serial);
  v_pdf_path := v_s.tenant_id::text || '/' || v_s.campus_id::text || '/' || p_type::text || '/' || replace(v_serial, '/', '-') || '.pdf';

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
      'id', v_template.id, 'certificate_type', v_template.certificate_type, 'board_code', v_template.board_code,
      'language', v_template.language, 'version', v_template.version, 'status', 'issued', 'title', v_template.title,
      'body_html', v_template.body_html, 'page_size', v_template.page_size
    ),
    'tenant', jsonb_build_object('name', v_s.tenant_name, 'name_ur', v_s.tenant_name_ur),
    'campus', jsonb_build_object('name', v_s.campus_name, 'name_ur', v_s.campus_name_ur, 'code', v_s.campus_code, 'city', v_s.campus_city),
    'letterhead_storage_path', (public.resolve_branding(v_s.campus_id, 'letterhead'::public.branding_asset_type)) ->> 'storage_path',
    'logo_storage_path', (public.resolve_branding(v_s.campus_id, 'logo'::public.branding_asset_type)) ->> 'storage_path',
    'seal', v_seal,
    'values', v_values
  );

  insert into public.certificate_issue (
    tenant_id, campus_id, student_id, enrolment_id, session_id, certificate_type,
    serial_no, template_id, template_version, language, pdf_path, payload_snapshot, issued_by, signing_identity_id
  ) values (
    v_s.tenant_id, v_s.campus_id, p_student_id, v_e.id, v_session.id, p_type,
    v_serial, v_template.id, v_template.version, v_template.language, v_pdf_path, v_snapshot, v_uid, v_identity_id
  )
  returning id into v_issue_id;

  return jsonb_build_object(
    'issue_id', v_issue_id, 'serial_no', v_serial, 'pdf_path', v_pdf_path, 'certificate_type', p_type, 'status', 'issued',
    'template_id', v_template.id, 'template_version', v_template.version, 'language', v_template.language,
    'signing_identity_id', v_identity_id, 'payload_snapshot', v_snapshot
  );
end;
$function$

;

CREATE OR REPLACE FUNCTION public.issue_character_certificate(p_student_id uuid, p_conduct text, p_period_from date DEFAULT NULL::date, p_period_to date DEFAULT NULL::date, p_remarks text DEFAULT NULL::text, p_board_code text DEFAULT NULL::text, p_language certificate_language DEFAULT 'en'::certificate_language)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant_id   uuid := app.auth_tenant_id();
  v_role        text := app.auth_role();
  v_uid         uuid := (select auth.uid());
  v_s           record;
  v_e           record;
  v_session     record;
  v_span        jsonb;
  v_from        date;
  v_to          date;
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
begin
  if v_role not in ('super_admin', 'owner', 'principal', 'admissions_officer') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select s.tenant_id, s.campus_id, s.deleted_at,
         s.name_en, s.name_ur, s.father_name_en, s.father_name_ur, s.gr_number,
         s.dob, s.gender::text as gender, s.religion, s.b_form_no,
         c.name as campus_name, c.name_ur as campus_name_ur, c.code as campus_code, c.city as campus_city,
         t.name as tenant_name, t.name_ur as tenant_name_ur
    into v_s
    from public.student s
    join public.campus c on c.id = s.campus_id
    join public.tenant t on t.id = s.tenant_id
   where s.id = p_student_id
     and s.tenant_id = v_tenant_id;

  if not found or v_s.deleted_at is not null then
    raise exception 'STUDENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_role not in ('super_admin', 'owner') and not (v_s.campus_id = any(app.auth_campus_ids())) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if coalesce(p_conduct, '') not in ('Excellent', 'Very Good', 'Good', 'Satisfactory') then
    raise exception 'CONDUCT_GRADE_INVALID'
      using errcode = '23514',
            detail = format('conduct=%s permitted=Excellent,Very Good,Good,Satisfactory', coalesce(p_conduct, '(null)')),
            hint = 'Conduct must be one of Excellent, Very Good, Good or Satisfactory.';
  end if;

  v_span := public.student_attendance_span(p_student_id);
  v_from := coalesce(p_period_from, (v_span ->> 'period_from')::date);
  v_to   := coalesce(p_period_to,   (v_span ->> 'period_to')::date);

  if v_from is null or v_to is null then
    raise exception 'ATTENDANCE_PERIOD_UNKNOWN'
      using errcode = 'P0002',
            detail = format('student_id=%s enrolment_count=%s', p_student_id, v_span ->> 'enrolment_count'),
            hint = 'This student has no enrolment history to derive the period from; state it explicitly.';
  end if;
  if v_to < v_from then
    raise exception 'PERIOD_END_BEFORE_START'
      using errcode = '23514',
            detail = format('period_from=%s period_to=%s', v_from, v_to),
            hint = 'The end of the attendance period cannot precede its start.';
  end if;
  if v_to > v_issued_on then
    raise exception 'PERIOD_IN_FUTURE'
      using errcode = '23514',
            detail = format('period_to=%s today=%s', v_to, v_issued_on),
            hint = 'A certificate cannot certify conduct that has not happened yet.';
  end if;

  select e.id, e.deleted_at,
         cl.name_en as class_name,
         cs.name as section_name,
         sess.name as session_name
    into v_e
    from public.enrolment e
    join public.class_level cl on cl.id = e.class_level_id
    join public.class_section cs on cs.id = e.section_id
    join public.academic_session sess on sess.id = e.session_id
   where e.student_id = p_student_id
     and e.deleted_at is null
   order by (sess.starts_on <= current_date) desc, e.joined_on desc, sess.starts_on desc
   limit 1;

  select s.id, s.name
    into v_session
    from public.academic_session s
   where s.tenant_id = v_tenant_id
     and s.is_current
     and (s.campus_id = v_s.campus_id or s.campus_id is null)
   order by (s.campus_id is not null) desc
   limit 1;
  if not found then
    raise exception 'ACADEMIC_SESSION_NOT_FOUND'
      using errcode = 'P0002',
            hint = 'A certificate serial belongs to an academic session; the campus has no current one.';
  end if;

  v_template_id := public.resolve_certificate_template(
    v_s.campus_id, 'character'::public.certificate_type, p_board_code, p_language);
  if v_template_id is null then
    raise exception 'TEMPLATE_NOT_FOUND'
      using errcode = 'P0002',
            detail = format('campus_id=%s board_code=%s language=%s', v_s.campus_id, p_board_code, p_language),
            hint = 'Activate a Character Certificate template for this campus, board and language first.';
  end if;
  select * into v_template from public.certificate_template where id = v_template_id;

  select au.full_name into v_signatory
    from public.app_user au where au.user_id = v_uid;

  v_identity := public.resolve_signing_identity(v_s.campus_id);
  v_identity_id := (v_identity ->> 'signing_identity_id')::uuid;

  v_values := jsonb_build_object(
    'school.name_en',            v_s.tenant_name,
    'school.name_ur',            v_s.tenant_name_ur,
    'campus.name',               v_s.campus_name,
    'campus.code',               v_s.campus_code,
    'issue.date',                to_char(v_issued_on, 'DD-MM-YYYY'),
    'issue.place',               v_s.campus_city,
    'student.name_en',           v_s.name_en,
    'student.name_ur',           v_s.name_ur,
    'student.father_name_en',    v_s.father_name_en,
    'student.father_name_ur',    v_s.father_name_ur,
    'student.gr_number',         v_s.gr_number,
    'student.dob',               to_char(v_s.dob, 'DD-MM-YYYY'),
    'student.dob_words',         public.dob_to_words(v_s.dob, v_template.language::text),
    'student.gender',            initcap(v_s.gender),
    'student.religion',          v_s.religion,
    'student.b_form_no',         v_s.b_form_no,
    'enrolment.class_name',      v_e.class_name,
    'enrolment.section_name',    v_e.section_name,
    'enrolment.session_name',    v_e.session_name,
    'enrolment.joined_on',       to_char(v_from, 'DD-MM-YYYY'),
    'character.conduct_grade',   p_conduct,
    'character.period_from',     to_char(v_from, 'DD-MM-YYYY'),
    'character.period_to',       to_char(v_to, 'DD-MM-YYYY'),
    'character.remarks',         p_remarks,
    'signatory.name',            coalesce(v_identity ->> 'holder_name', nullif(v_signatory, '')),
    'signatory.designation',     coalesce(v_identity ->> 'designation', initcap(replace(v_role, '_', ' ')))
  );

  v_serial := public.allocate_certificate_serial(
    v_s.campus_id, 'character'::public.certificate_type, v_session.id);
  v_values := v_values || jsonb_build_object('issue.serial_no', v_serial);

  v_pdf_path := v_s.tenant_id::text || '/' || v_s.campus_id::text || '/character/'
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
    'tenant', jsonb_build_object('name', v_s.tenant_name, 'name_ur', v_s.tenant_name_ur),
    'campus', jsonb_build_object('name', v_s.campus_name, 'name_ur', v_s.campus_name_ur,
                                 'code', v_s.campus_code, 'city', v_s.campus_city),
    'letterhead_storage_path',
      (public.resolve_branding(v_s.campus_id, 'letterhead'::public.branding_asset_type)) ->> 'storage_path',
    'logo_storage_path',
      (public.resolve_branding(v_s.campus_id, 'logo'::public.branding_asset_type)) ->> 'storage_path',
    'seal', v_seal,
    'values', v_values
  );

  insert into public.certificate_issue (
    tenant_id, campus_id, student_id, enrolment_id, session_id, certificate_type,
    serial_no, template_id, template_version, language, pdf_path, payload_snapshot, issued_by,
    signing_identity_id
  ) values (
    v_s.tenant_id, v_s.campus_id, p_student_id, v_e.id, v_session.id, 'character',
    v_serial, v_template.id, v_template.version, v_template.language, v_pdf_path, v_snapshot, v_uid,
    v_identity_id
  )
  returning id into v_issue_id;

  return jsonb_build_object(
    'issue_id',            v_issue_id,
    'serial_no',           v_serial,
    'pdf_path',            v_pdf_path,
    'certificate_type',    'character',
    'status',              'issued',
    'template_id',         v_template.id,
    'template_version',    v_template.version,
    'language',            v_template.language,
    'period_from',         v_from,
    'period_to',           v_to,
    'signing_identity_id', v_identity_id,
    'payload_snapshot',    v_snapshot
  );
end;
$function$

;

