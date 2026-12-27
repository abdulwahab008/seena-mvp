'use server';

import { revalidatePath } from 'next/cache';
import {
  createStudentSchema,
  linkGuardianSchema,
  enrolStudentSchema,
  proposeFeePlanOverrideSchema,
  requestConcessionAwardSchema,
  decideConcessionAwardSchema,
  postLedgerEntrySchema,
  reverseLedgerEntrySchema,
  reversePaymentSchema,
  recordPaymentSchema,
  setStudentElectiveChoiceSchema,
  withdrawStudentSchema,
  readmitStudentSchema,
  studentMedicalSchema,
} from '@/lib/validation/students';
import { siteUrl } from '@/lib/auth/recovery';
import { IMPERSONATION_WRITE_BLOCKED_MESSAGE, isImpersonationWriteBlocked } from '@/lib/impersonation';
import { supabaseServer } from '@/lib/supabase/server';
import { toMobileE164 } from '@/lib/phone';
import { withFieldErrors, onField } from '@/lib/field-errors';

export type CreateStudentState = { error: string | null; studentId: string | null; enrolError?: string | null };

// FR-C04: create a student profile. GR allocation (FR-C01), B-Form
// normalization and duplicate detection all happen inside create_student()
// itself — this action only shapes the client-facing error.
export async function createStudent(_prev: CreateStudentState, formData: FormData): Promise<CreateStudentState> {
  const parsed = createStudentSchema.safeParse({
    campusId: formData.get('campusId'),
    nameEn: formData.get('nameEn'),
    nameUr: formData.get('nameUr') || undefined,
    dob: formData.get('dob'),
    gender: formData.get('gender'),
    fatherNameEn: formData.get('fatherNameEn') || undefined,
    fatherNameUr: formData.get('fatherNameUr') || undefined,
    bFormNo: formData.get('bFormNo') || undefined,
    sectionId: formData.get('sectionId') || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error), studentId: null };

  const supabase = await supabaseServer();
  // A school that has no classes yet can still admit; everyone else chooses one.
  if (!parsed.data.sectionId) {
    const { count } = await supabase
      .from('class_section')
      .select('id', { count: 'exact', head: true })
      .eq('campus_id', parsed.data.campusId)
      .eq('is_active', true)
      .eq('is_current', true);
    if (count) return { error: 'Choose a class.', studentId: null };
  }
  const { data: studentId, error } = await supabase.rpc('create_student', {
    p_campus_id: parsed.data.campusId,
    p_name_en: parsed.data.nameEn,
    p_dob: parsed.data.dob,
    p_gender: parsed.data.gender,
    p_name_ur: parsed.data.nameUr,
    p_father_name_en: parsed.data.fatherNameEn,
    p_father_name_ur: parsed.data.fatherNameUr,
    p_b_form_no: parsed.data.bFormNo,
  });

  if (error) {
    if (error.message.includes('BFORM_INVALID_FORMAT')) return { error: 'B-Form number must resolve to 13 digits.', studentId: null };
    if (error.message.includes('BFORM_DUPLICATE')) return { error: 'Another student already holds this B-Form number.', studentId: null };
    if (error.message.includes('chk_dob_reasonable'))
      return { error: 'Date of birth must be in the past and imply an age under 25.', studentId: null };
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to admit students at this campus.', studentId: null };
    return { error: 'Could not save the student.', studentId: null };
  }

  revalidatePath('/students');
  if (!parsed.data.sectionId) return { error: null, studentId };
  const enrolled = await enrolStudentIntoSection(studentId, { error: null }, formData);
  return { error: null, studentId, enrolError: enrolled.error };
}

export type LinkGuardianState = { error: string | null };

// FR-C09/C10: find-or-create the guardian by CNIC (dedup), then link them
// to the student. Both RPCs enforce their own authorization and business
// rules (billing-recipient requirement, primary-guardian exclusivity).
export async function linkGuardianToStudent(studentId: string, _prev: LinkGuardianState, formData: FormData): Promise<LinkGuardianState> {
  const parsed = linkGuardianSchema.safeParse({
    nameEn: formData.get('nameEn'),
    cnic: formData.get('cnic') || undefined,
    phone: formData.get('phone') || undefined,
    relationship: formData.get('relationship'),
    isPrimary: formData.get('isPrimary') === 'on',
    receivesBilling: formData.get('receivesBilling') === 'on',
    mayCollectChild: formData.get('mayCollectChild') === 'on',
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };
  // Stored as typed ("0300…"), the number could neither receive SMS nor sign in to the portal.
  // A parent who lives abroad is recorded with the country code, so they can still sign in.
  const phone = parsed.data.phone ? toMobileE164(parsed.data.phone) : undefined;
  if (phone === null) return { error: 'Enter a mobile number, e.g. 0300 1234567. For a number outside Pakistan, start with + and the country code, e.g. +971 50 1234567.' };

  const supabase = await supabaseServer();
  // The same person linked again in the same role is how a missing phone or CNIC gets added:
  // fill those in on the existing guardian instead of creating a second one.
  const { data: sameRole } = await supabase
    .from('student_guardian')
    .select('guardian_id, guardian(name_en)')
    .eq('student_id', studentId)
    .eq('relationship', parsed.data.relationship)
    .is('to_date', null);
  const wanted = parsed.data.nameEn.trim().toLowerCase();
  const existing = (sameRole ?? []).find((r) => (Array.isArray(r.guardian) ? r.guardian[0] : r.guardian)?.name_en.trim().toLowerCase() === wanted);
  if (existing) {
    if (!phone && !parsed.data.cnic) return { error: `${parsed.data.nameEn.trim()} is already linked as ${parsed.data.relationship}.` };
    const { error: fillError } = await supabase.rpc('fill_guardian_contact', {
      p_student_id: studentId,
      p_guardian_id: existing.guardian_id,
      p_phone_e164: phone ?? undefined,
      p_cnic: parsed.data.cnic,
    });
    if (fillError) {
      if (fillError.code === '23505') return { error: 'That CNIC belongs to another guardian.' };
      if (fillError.message.includes('ID_INVALID_FORMAT')) return { error: 'CNIC must resolve to 13 digits.' };
      return { error: 'Could not update the guardian.' };
    }
    revalidatePath(`/students/${studentId}`);
    return { error: null };
  }
  const { data: guardianId, error: findError } = await supabase.rpc('fn_find_or_create_guardian', {
    p_name_en: parsed.data.nameEn,
    p_cnic: parsed.data.cnic,
    p_phone_e164: phone,
  });
  if (findError) {
    if (findError.message.includes('ID_INVALID_FORMAT')) return { error: 'CNIC must resolve to 13 digits.' };
    return { error: 'Could not save the guardian.' };
  }

  const { error: linkError } = await supabase.rpc('link_guardian', {
    p_student_id: studentId,
    p_guardian_id: guardianId,
    p_relationship: parsed.data.relationship,
    p_is_primary: parsed.data.isPrimary,
    p_receives_billing: parsed.data.receivesBilling,
    p_may_collect_child: parsed.data.mayCollectChild,
  });
  if (linkError) {
    if (linkError.message.includes('PRIMARY_GUARDIAN_EXISTS')) return { error: 'This student already has a primary guardian.' };
    if (linkError.message.includes('fee notices')) return { error: 'At least one guardian must receive fee notices.' };
    return { error: 'Could not link the guardian.' };
  }

  revalidatePath(`/students/${studentId}`);
  return { error: null };
}

export type SendGuardianInviteState = { error: string | null; result: { link: string; expiresAt: string; queued: boolean } | null };

// FR-C11: send (or re-send, superseding any outstanding one) a portal
// activation link. The raw token only ever exists in this one response —
// only its hash is stored — so a 'print' channel result is shown once here
// for the officer to hand the guardian a slip, never persisted or re-
// fetchable afterward.
export async function sendGuardianPortalInvite(
  guardianId: string,
  channel: 'whatsapp' | 'sms' | 'print',
  _prev: SendGuardianInviteState,
  _formData: FormData,
): Promise<SendGuardianInviteState> {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('send_guardian_invite', { p_guardian_id: guardianId, p_channel: channel, p_base_url: siteUrl() });
  if (error) {
    if (error.message.includes('GUARDIAN_PHONE_MISSING')) return { error: 'This guardian has no phone number on file.', result: null };
    if (error.message.includes('GUARDIAN_ALREADY_ACTIVE')) return { error: 'This guardian already has a portal account.', result: null };
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to send portal invites.', result: null };
    return { error: 'Could not send the invite.', result: null };
  }

  const payload = data as { token: string; expires_at: string; queued?: boolean };
  return {
    error: null,
    result: { link: `${siteUrl()}/guardian/activate/${payload.token}`, expiresAt: payload.expires_at, queued: payload.queued === true },
  };
}

export type EnrolStudentState = { error: string | null };

// FR-E03/C02: enrol into a section. Capacity, gender restriction and the
// advisory-lock race guard all live inside enrol_student() itself.
export async function enrolStudentIntoSection(studentId: string, _prev: EnrolStudentState, formData: FormData): Promise<EnrolStudentState> {
  const parsed = enrolStudentSchema.safeParse({ sectionId: formData.get('sectionId') });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('enrol_student', { p_section_id: parsed.data.sectionId, p_student_id: studentId });

  if (error) {
    if (error.message.includes('SECTION_FULL')) return { error: 'This section is full.' };
    if (error.message.includes('SECTION_GENDER_RESTRICTED')) return { error: 'This section does not admit this student’s gender.' };
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to enrol students at this campus.' };
    return { error: 'Could not enrol the student.' };
  }

  revalidatePath(`/students/${studentId}`);
  return { error: null };
}

export type FeePlanActionState = { error: string | null };

// FR-K04: propose lowering (or raising) a fee plan line's amount.
// amountRupees converts to paisa only here, at the server-action boundary
// — never touches the live amount_paisa until a Principal approves.
export async function proposeFeePlanOverride(studentId: string, _prev: FeePlanActionState, formData: FormData): Promise<FeePlanActionState> {
  const parsed = proposeFeePlanOverrideSchema.safeParse({
    lineId: formData.get('lineId'),
    amountRupees: formData.get('amountRupees'),
    reason: formData.get('reason'),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('propose_fee_plan_override', {
    p_line_id: parsed.data.lineId,
    p_new_amount_paisa: Math.round(parsed.data.amountRupees * 100),
    p_reason: parsed.data.reason,
  });
  if (error) {
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to adjust fee plan lines.' };
    return { error: 'Could not propose the adjustment.' };
  }

  revalidatePath(`/students/${studentId}`);
  return { error: null };
}

// FR-K04: approve or reject a pending override. Approval is the only path
// that ever moves amount_paisa after the plan's initial snapshot.
export async function decideFeePlanOverride(studentId: string, lineId: string, approve: boolean): Promise<FeePlanActionState> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('decide_fee_plan_override', { p_line_id: lineId, p_approve: approve });
  if (error) {
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to decide fee plan overrides.' };
    if (error.message.includes('OVERRIDE_NOT_PENDING')) return { error: 'This override was already decided.' };
    return { error: 'Could not record the decision.' };
  }

  revalidatePath(`/students/${studentId}`);
  return { error: null };
}

// FR-K04: remove a fee plan line. End-dated to the close of the current
// billing month inside remove_fee_plan_line() — never deleted, so a
// challan already issued this month stays correct.
export async function removeFeePlanLine(studentId: string, lineId: string): Promise<FeePlanActionState> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('remove_fee_plan_line', { p_line_id: lineId });
  if (error) {
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to remove fee plan lines.' };
    if (error.message.includes('ALREADY_REMOVED')) return { error: 'This line was already removed.' };
    return { error: 'Could not remove the line.' };
  }

  revalidatePath(`/students/${studentId}`);
  return { error: null };
}

// FR-K06: request a concession award against a published scheme.
// Value-vs-scheme-max_value and requires_document are enforced inside
// request_concession_award() itself.
export async function requestConcessionAward(
  studentId: string,
  enrolmentId: string,
  _prev: FeePlanActionState,
  formData: FormData
): Promise<FeePlanActionState> {
  const parsed = requestConcessionAwardSchema.safeParse({
    schemeId: formData.get('schemeId'),
    value: formData.get('value'),
    effectiveFrom: formData.get('effectiveFrom'),
    effectiveTo: formData.get('effectiveTo'),
    documentPath: formData.get('documentPath') || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('request_concession_award', {
    p_enrolment_id: enrolmentId,
    p_scheme_id: parsed.data.schemeId,
    p_value: parsed.data.value,
    p_effective_from: parsed.data.effectiveFrom,
    p_effective_to: parsed.data.effectiveTo,
    p_document_paths: parsed.data.documentPath ? [parsed.data.documentPath] : [],
  });
  if (error) {
    if (error.message.includes('VALUE_EXCEEDS_MAXIMUM')) return { error: 'This value exceeds the scheme’s maximum.' };
    if (error.message.includes('DOCUMENT_REQUIRED')) return { error: 'This scheme requires a supporting document.' };
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to request concession awards.' };
    return { error: 'Could not submit the request.' };
  }

  revalidatePath(`/students/${studentId}`);
  return { error: null };
}

// FR-K06: approve or reject a pending award. Gated inside
// decide_concession_award() to the scheme's own approver_role.
export async function decideConcessionAward(
  studentId: string,
  awardId: string,
  approve: boolean,
  rejectionReason?: string
): Promise<FeePlanActionState> {
  const parsed = decideConcessionAwardSchema.safeParse({ awardId, approve, rejectionReason });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('decide_concession_award', {
    p_award_id: parsed.data.awardId,
    p_approve: parsed.data.approve,
    p_rejection_reason: parsed.data.rejectionReason,
  });
  if (error) {
    if (error.message.includes('CONCESSION_SELF_APPROVAL')) {
      return { error: 'You asked for this concession (or last changed its value), so someone else has to approve it.' };
    }
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to decide this award.' };
    if (error.message.includes('AWARD_NOT_PENDING')) return { error: 'This award was already decided.' };
    return { error: 'Could not record the decision.' };
  }

  revalidatePath(`/students/${studentId}`);
  return { error: null };
}

// FR-K14: post a ledger entry. amountRupees converts to paisa only here —
// amount_paisa is bigint end to end, direction carries the sign.
export async function postLedgerEntry(studentId: string, enrolmentId: string, _prev: FeePlanActionState, formData: FormData): Promise<FeePlanActionState> {
  const parsed = postLedgerEntrySchema.safeParse({
    entryType: formData.get('entryType'),
    amountRupees: formData.get('amountRupees'),
    direction: formData.get('direction'),
    reason: formData.get('reason') || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('post_ledger_entry', {
    p_enrolment_id: enrolmentId,
    p_entry_type: parsed.data.entryType,
    p_amount_paisa: Math.round(parsed.data.amountRupees * 100),
    p_direction: parsed.data.direction,
    p_reason: parsed.data.reason,
  });
  if (error) {
    // post_ledger_entry(): a debit charge is the accountant's; anything that lowers dues is the owner's, with a reason.
    if (error.message.includes('FORBIDDEN')) return { error: 'Only the owner can post an entry that lowers what a family owes.' };
    if (error.message.includes('REASON_TOO_SHORT')) return { error: 'Write the reason for this entry (at least 15 characters).' };
    return { error: 'Could not post the entry.' };
  }

  revalidatePath(`/students/${studentId}`);
  return { error: null };
}

// FR-K15: reverse a ledger entry — the only correction path for an
// append-only ledger. Owner-only, gated inside reverse_ledger_entry().
export async function reverseLedgerEntry(studentId: string, _prev: FeePlanActionState, formData: FormData): Promise<FeePlanActionState> {
  const parsed = reverseLedgerEntrySchema.safeParse({
    ledgerId: formData.get('ledgerId'),
    reason: formData.get('reason'),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('reverse_ledger_entry', {
    p_ledger_id: parsed.data.ledgerId,
    p_reason: parsed.data.reason,
  });
  if (error) {
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to reverse ledger entries — Owner only.' };
    if (error.message.includes('CANNOT_REVERSE_A_REVERSAL')) return { error: 'A reversal entry cannot itself be reversed.' };
    if (error.message.includes('duplicate key')) return { error: 'This entry was already reversed.' };
    return { error: 'Could not reverse the entry.' };
  }

  revalidatePath(`/students/${studentId}`);
  return { error: null };
}

// Audit FIN-09: take a payment back (a bounced cheque, an entry against the wrong student).
// reverse_payment() undoes all of it in one step: the ledger, what the payment settled on the
// challans, the receipt and the accounts voucher. Owner only.
export async function reversePayment(studentId: string, _prev: FeePlanActionState, formData: FormData): Promise<FeePlanActionState> {
  const parsed = reversePaymentSchema.safeParse({ paymentId: formData.get('paymentId'), reason: formData.get('reason') });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('reverse_payment', { p_payment_id: parsed.data.paymentId, p_reason: parsed.data.reason });
  if (error) {
    if (isImpersonationWriteBlocked(error.message)) return { error: IMPERSONATION_WRITE_BLOCKED_MESSAGE };
    if (error.message.includes('FORBIDDEN')) return { error: 'Only the owner can reverse a payment.' };
    if (error.message.includes('PAYMENT_ALREADY_REVERSED')) return { error: 'This payment was already reversed.' };
    if (error.message.includes('PAYMENT_NOT_FOUND')) return { error: 'Payment not found.' };
    if (error.message.includes('REASON_TOO_SHORT')) return { error: 'Write why, in at least 15 characters.' };
    return { error: 'Could not reverse the payment.' };
  }

  revalidatePath(`/students/${studentId}`);
  return { error: null };
}

// FR-K16: record a payment. The waterfall allocation across outstanding
// challans/heads runs inside record_payment() itself, in the same
// transaction as the payment insert — this action only shapes the
// client-facing error.
export async function recordPayment(studentId: string, enrolmentId: string, _prev: FeePlanActionState, formData: FormData): Promise<FeePlanActionState> {
  const parsed = recordPaymentSchema.safeParse({
    amountRupees: formData.get('amountRupees'),
    mode: formData.get('mode'),
    referenceNo: formData.get('referenceNo') || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('record_payment', {
    p_enrolment_id: enrolmentId,
    p_amount_paisa: Math.round(parsed.data.amountRupees * 100),
    p_mode: parsed.data.mode,
    p_reference_no: parsed.data.referenceNo,
  });
  if (error) {
    if (error.message.includes('FORBIDDEN')) {
      return { error: parsed.data.mode === 'adjustment' ? 'Only the owner can record an adjustment.' : 'You do not have permission to record payments.' };
    }
    if (error.message.includes('ADJUSTMENT_NEEDS_REASON')) return { error: 'Write the reason for the adjustment in the reference (at least 10 characters).' };
    if (error.message.includes('AMOUNT_MUST_BE_POSITIVE')) return { error: 'Enter a positive amount.' };
    return { error: 'Could not record the payment.' };
  }

  revalidatePath(`/students/${studentId}`);
  return { error: null };
}

export type DeleteStudentState = { error: string | null };

// FR-A15: soft delete. Cascades to the student's own live enrolment (and
// that enrolment's unpaid challans) inside soft_delete() itself — nothing
// here to orchestrate beyond shaping the client-facing error.
export async function deleteStudent(studentId: string): Promise<DeleteStudentState> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('soft_delete', { p_table: 'student', p_id: studentId });
  if (error) {
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to delete this student.' };
    if (error.message.includes('STUDENT_NOT_FOUND')) return { error: 'Student not found.' };
    return { error: 'Could not delete the student.' };
  }

  revalidatePath('/students');
  revalidatePath('/students/recycle-bin');
  return { error: null };
}

export type RestoreStudentState = { error: string | null };

// FR-A15 AC2/AC4: Owner/Super Admin-only restore — enforced inside
// restore_record() itself, which also brings the student's enrolment and
// its challans back exactly as they were.
export async function restoreStudent(studentId: string): Promise<RestoreStudentState> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('restore_record', { p_table: 'student', p_id: studentId });
  if (error) {
    if (error.message.includes('FORBIDDEN')) return { error: 'Only an Owner or Super Admin can restore a deleted student.' };
    if (error.message.includes('STUDENT_NOT_FOUND')) return { error: 'This student was not found in the Recycle Bin.' };
    return { error: 'Could not restore the student.' };
  }

  revalidatePath('/students/recycle-bin');
  revalidatePath('/students');
  return { error: null };
}

export type SetElectiveChoiceState = { error: string | null };

// FR-F07: which specific subject a student picked within an elective
// bucket. set_student_elective_choice() itself validates the subject is
// actually part of that bucket in the curriculum — this action only
// shapes the client-facing error.
export async function setElectiveChoice(studentId: string, _prev: SetElectiveChoiceState, formData: FormData): Promise<SetElectiveChoiceState> {
  const parsed = setStudentElectiveChoiceSchema.safeParse({
    sessionId: formData.get('sessionId'),
    classLevelId: formData.get('classLevelId'),
    electiveBucket: formData.get('electiveBucket'),
    subjectId: formData.get('subjectId'),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_student_elective_choice', {
    p_student_id: studentId,
    p_session_id: parsed.data.sessionId,
    p_class_level_id: parsed.data.classLevelId,
    p_elective_bucket: parsed.data.electiveBucket,
    p_subject_id: parsed.data.subjectId,
  });
  if (error) {
    if (error.message.includes('SUBJECT_NOT_IN_BUCKET')) return { error: 'This subject is not part of that elective bucket.' };
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to set elective choices.' };
    if (error.message.includes('STUDENT_NOT_FOUND')) return { error: 'Student not found.' };
    return { error: 'Could not save the elective choice.' };
  }

  revalidatePath(`/students/${studentId}`);
  return { error: null };
}

export type UpdateStudentState = { error: string | null };

/** A refusal about one field of the form: the form shows it under that field (audit UX-08). */

// Correct a student's own details. The GR number is permanent and is not part of this.
// The form posts only the fields its user changed; every other field keeps the value currently saved,
// so two people editing different fields of the same student do not overwrite each other.
export async function updateStudentDetails(studentId: string, _prev: UpdateStudentState, formData: FormData): Promise<UpdateStudentState> {
  const supabase = await supabaseServer();
  const { data: current } = await supabase
    .from('student')
    .select('name_en, name_ur, dob, gender, father_name_en, b_form_no, category_id, region_id, previous_school_id')
    .eq('id', studentId)
    .maybeSingle();
  if (!current) return { error: 'This student could not be found.' };
  const field = (name: string, saved: string | null) => (formData.has(name) ? String(formData.get(name) ?? '') : (saved ?? ''));

  const gender = field('gender', current.gender);
  const nameEn = field('nameEn', current.name_en).trim();
  const dob = field('dob', current.dob);
  if (!nameEn) return onField('nameEn', "Enter the student's name.");
  if (dob !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(dob)) return onField('dob', 'Enter a date of birth, or leave it blank.');
  if (gender !== 'male' && gender !== 'female' && gender !== 'other') return onField('gender', 'Choose a gender.');

  const { error } = await supabase.rpc('update_student_details', {
    p_student_id: studentId,
    p_name_en: nameEn,
    p_dob: dob || null,
    p_gender: gender,
    p_name_ur: field('nameUr', current.name_ur) || undefined,
    p_father_name_en: field('fatherNameEn', current.father_name_en) || undefined,
    p_b_form_no: field('bFormNo', current.b_form_no) || undefined,
  });
  if (error) {
    if (error.message.includes('BFORM_INVALID_FORMAT')) return { error: 'A B-Form number has 13 digits.' };
    if (error.message.includes('BFORM_DUPLICATE')) return { error: 'Another student already has this B-Form number.' };
    if (error.message.includes('chk_dob_reasonable')) return { error: 'That date of birth is not possible for a student.' };
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to edit this student.' };
    return { error: 'Could not save the changes.' };
  }
  const { error: lookupError } = await supabase.rpc('set_student_lookups', {
    p_student_id: studentId,
    p_category_id: field('categoryId', current.category_id) || null,
    p_region_id: field('regionId', current.region_id) || null,
    p_previous_school_id: field('previousSchoolId', current.previous_school_id) || null,
  });
  if (lookupError) return { error: 'The details were saved, but not the category, region or previous school.' };
  if (formData.has('religion')) {
    const { error: religionError } = await supabase.rpc('set_student_religion', { p_student_id: studentId, p_religion: String(formData.get('religion') ?? '') });
    if (religionError) return { error: 'The details were saved, but not the religion.' };
  }
  revalidatePath(`/students/${studentId}`);
  revalidatePath('/students');
  return { error: null };
}

export async function setGuardianProfession(guardianId: string, professionId: string | null): Promise<{ error: string | null }> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_guardian_profession', { p_guardian_id: guardianId, p_profession_id: professionId });
  if (error) {
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to edit this guardian.' };
    return { error: 'Could not save the profession.' };
  }
  return { error: null };
}

export async function withdrawStudent(studentId: string, formData: FormData): Promise<{ error: string | null }> {
  const parsed = withdrawStudentSchema.safeParse({
    leavingDate: formData.get('leavingDate'),
    reason: formData.get('reason'),
    note: formData.get('note') || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('withdraw_student', {
    p_student_id: studentId,
    p_leaving_date: parsed.data.leavingDate,
    p_reason_code: parsed.data.reason,
    p_reason_note: parsed.data.note,
  });
  if (error) {
    if (error.message.includes('LEAVING_DATE_INVALID')) return { error: 'The leaving date cannot be in the future or before the student joined the class.' };
    if (error.message.includes('STUDENT_NOT_ACTIVE')) return { error: 'This student is not currently studying here.' };
    if (error.message.includes('FORBIDDEN')) return { error: 'Only the principal or owner can withdraw a student.' };
    return { error: 'Could not withdraw the student.' };
  }
  revalidatePath(`/students/${studentId}`);
  revalidatePath('/students');
  return { error: null };
}

export async function readmitStudent(studentId: string, formData: FormData): Promise<{ error: string | null }> {
  const parsed = readmitStudentSchema.safeParse({
    sectionId: formData.get('sectionId'),
    overrideReason: formData.get('overrideReason') || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('fn_readmit_student', {
    p_student_id: studentId,
    p_section_id: parsed.data.sectionId,
    p_override_reason: parsed.data.overrideReason,
  });
  if (error) {
    if (error.message.includes('READMISSION_BLOCKED')) return { error: 'This student is flagged "no readmission". Only the owner can readmit them.' };
    if (error.message.includes('OVERRIDE_REASON_REQUIRED')) return { error: 'Give a reason for overriding the "no readmission" flag.' };
    if (error.message.includes('ILLEGAL_STATUS_TRANSITION')) return { error: 'This student cannot be readmitted from their current status.' };
    if (error.message.includes('SECTION_FULL')) return { error: 'This section is full.' };
    if (error.message.includes('SECTION_GENDER_RESTRICTED')) return { error: 'This section does not admit this student’s gender.' };
    if (error.message.includes('FORBIDDEN')) return { error: 'Only the principal or owner can readmit a student.' };
    return { error: 'Could not readmit the student.' };
  }
  revalidatePath(`/students/${studentId}`);
  revalidatePath('/students');
  return { error: null };
}

export async function saveStudentMedical(studentId: string, formData: FormData): Promise<{ error: string | null }> {
  const parsed = studentMedicalSchema.safeParse({
    allergies: formData.get('allergies') ?? '',
    conditions: formData.get('conditions') ?? '',
    medications: formData.get('medications') ?? '',
    disabilityType: formData.get('disabilityType'),
    hasCriticalAllergy: formData.get('hasCriticalAllergy') === 'on',
    emergencyContactName: formData.get('emergencyContactName') ?? '',
    emergencyContactPhone: formData.get('emergencyContactPhone') ?? '',
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const d = parsed.data;
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('fn_upsert_student_medical', {
    p_student_id: studentId,
    p_allergies: d.allergies,
    p_conditions: d.conditions,
    p_medications: d.medications,
    p_disability_type: d.disabilityType,
    p_has_critical_allergy: d.hasCriticalAllergy,
    p_emergency_contact_name: d.emergencyContactName || undefined,
    p_emergency_contact_phone: d.emergencyContactPhone || undefined,
  });
  if (error) {
    if (error.message.includes('FORBIDDEN')) return { error: 'Only the principal, owner or nurse can edit medical details.' };
    return { error: 'Could not save the medical details.' };
  }
  revalidatePath(`/students/${studentId}`);
  return { error: null };
}

export async function setGuardianPortalAccess(studentId: string, guardianId: string, allowed: boolean): Promise<{ error: string | null }> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_guardian_portal_access', { p_student_id: studentId, p_guardian_id: guardianId, p_allowed: allowed });
  if (error) {
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to change portal access.' };
    return { error: 'Could not change portal access.' };
  }
  revalidatePath(`/students/${studentId}`);
  return { error: null };
}

export async function unlinkGuardianFromStudent(studentId: string, guardianId: string): Promise<{ error: string | null }> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('unlink_guardian', { p_student_id: studentId, p_guardian_id: guardianId });
  if (error) {
    if (error.message.includes('FORBIDDEN')) return { error: 'Only the Owner or Principal can remove a guardian.' };
    if (error.message.includes('fee notices'))
      return { error: 'This is the only guardian who receives fee notices. Link the replacement with "Receives fee notices" ticked first, then remove this one.' };
    return { error: 'Could not remove the guardian.' };
  }
  revalidatePath(`/students/${studentId}`);
  return { error: null };
}
