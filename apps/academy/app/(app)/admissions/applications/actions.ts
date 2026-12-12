'use server';

import { revalidatePath } from 'next/cache';
import {
  issueOfferSchema,
  respondToOfferSchema,
  setDocumentSubmissionSchema,
  uploadDocumentSchema,
  rejectDocumentSchema,
  recordAdmissionFeePaymentSchema,
  waiveAdmissionFeeSchema,
  enrolFromOfferSchema,
  closeApplicationSchema,
  DOCUMENT_TYPES,
} from '@/lib/validation/admissions';
import {
  MAX_DOCUMENT_FILE_SIZE,
  ALLOWED_DOCUMENT_MIME_TYPES,
  GUARDIAN_RELATIONSHIPS,
} from '@/lib/validation/common';
import { supabaseServer } from '@/lib/supabase/server';
import { toPkMobile } from '@/lib/student-import';
import { parseOptionalRupees } from '@/lib/money';
import { contentMatchesType } from '@/lib/uploads/sniff';
import { withFieldErrors, type FieldErrors } from '@/lib/field-errors';

export type IssueOfferState = { error: string | null };

// FR-B15/B06: issue an offer. Seat availability (now offer-aware, see
// FR-B06's fix) and every authorization check live inside fn_issue_offer()
// — this action only shapes the client-facing error.
export async function issueOffer(applicationId: string, _prev: IssueOfferState, formData: FormData): Promise<IssueOfferState> {
  const parsed = issueOfferSchema.safeParse({
    applicationId,
    feeAmount: formData.get('feeAmount'),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('fn_issue_offer', {
    p_application_id: parsed.data.applicationId,
    p_admission_fee_amount: parsed.data.feeAmount,
  });
  if (error) {
    if (error.message.includes('NO_SEATS_AVAILABLE')) return { error: 'No seats available for this class.' };
    if (error.message.includes('DOCUMENTS_INCOMPLETE')) return { error: 'Required documents are missing. Mark each one verified (or promised with a deadline) before making an offer.' };
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to issue offers for this campus.' };
    if (error.message.includes('OFFER_VALID_DAYS_INVALID')) return { error: 'An offer can be valid for 1 to 90 days.' };
    if (error.message.includes('duplicate key')) return { error: 'An active offer already exists for this application.' };
    return { error: 'Could not issue the offer.' };
  }

  revalidatePath('/admissions/applications');
  return { error: null };
}

export type RespondToOfferState = { error: string | null };

// FR-B16: record a guardian's response to an offer. Staff-side action for
// now — there is no guardian portal yet for them to do this themselves.
export async function respondToOffer(_prev: RespondToOfferState, formData: FormData): Promise<RespondToOfferState> {
  const parsed = respondToOfferSchema.safeParse({
    offerId: formData.get('offerId'),
    response: formData.get('response'),
    declineReason: formData.get('declineReason') || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('fn_respond_to_offer', {
    p_offer_id: parsed.data.offerId,
    p_response: parsed.data.response,
    p_decline_reason: parsed.data.declineReason,
  });
  if (error) {
    if (error.message.includes('DECLINE_REASON_REQUIRED')) return { error: 'Choose a reason for declining.' };
    if (error.message.includes('OFFER_NOT_RESPONDABLE')) return { error: 'This offer can no longer be responded to.' };
    if (error.message.includes('OFFER_NOT_FOUND')) return { error: 'Offer not found.' };
    return { error: 'Could not record the response.' };
  }

  revalidatePath('/admissions/applications');
  return { error: null };
}

export type JoinWaitlistState = { error: string | null };

// FR-B07: queue an applicant for the next seat that opens up.
export async function joinWaitlist(applicationId: string): Promise<JoinWaitlistState> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('join_waitlist', { p_application_id: applicationId });
  if (error) {
    if (error.message.includes('ALREADY_WAITLISTED')) return { error: 'This application is already on the waitlist.' };
    if (error.message.includes('APPLICATION_NOT_WAITLISTABLE')) return { error: 'This application can no longer join the waitlist.' };
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to manage the waitlist.' };
    return { error: 'Could not add to the waitlist.' };
  }

  revalidatePath('/admissions/applications');
  return { error: null };
}

export type RemoveFromWaitlistState = { error: string | null };

// FR-B07: a family withdraws, or the officer removes them manually — the
// reason is recorded on the audit trail.
export async function removeFromWaitlist(waitlistId: string, reason: string): Promise<RemoveFromWaitlistState> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('remove_from_waitlist', { p_waitlist_id: waitlistId, p_reason: reason });
  if (error) {
    if (error.message.includes('REMOVAL_REASON_REQUIRED')) return { error: 'Enter a reason for removing this applicant.' };
    if (error.message.includes('NOT_WAITING')) return { error: 'This applicant is no longer waiting.' };
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to manage the waitlist.' };
    return { error: 'Could not remove this applicant from the waitlist.' };
  }

  revalidatePath('/admissions/applications');
  return { error: null };
}

export type ChecklistItem = { doc_type: string; is_mandatory: boolean; min_count: number };
export type MissingItem = { doc_type: string; required: number; have: number; missing: number };
export type ChecklistState = { error: string | null; complete: boolean | null; missing: MissingItem[] | null };

// FR-B09: the checklist an application was actually submitted under —
// frozen at submission time, never re-evaluated against today's config.
export async function checkChecklistCompleteness(applicationId: string): Promise<ChecklistState> {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('fn_checklist_completeness', { p_application_id: applicationId });
  if (error) return { error: 'Could not check the checklist.', complete: null, missing: null };

  const result = data as { complete: boolean; missing: MissingItem[] };
  return { error: null, complete: result.complete, missing: result.missing };
}

export type SetDocumentSubmissionState = { error: string | null };

// FR-B09: record a document's status against an application's frozen
// checklist. 'promised' also creates a follow-up task for the deadline
// (set_document_submission()'s own job, not this action's).
export async function setDocumentSubmission(_prev: SetDocumentSubmissionState, formData: FormData): Promise<SetDocumentSubmissionState> {
  const parsed = setDocumentSubmissionSchema.safeParse({
    applicationId: formData.get('applicationId'),
    docType: formData.get('docType'),
    status: formData.get('status'),
    uploadedCount: formData.get('uploadedCount') || undefined,
    promisedDeadline: formData.get('promisedDeadline') || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_document_submission', {
    p_application_id: parsed.data.applicationId,
    p_doc_type: parsed.data.docType,
    p_status: parsed.data.status,
    p_uploaded_count: parsed.data.uploadedCount,
    p_promised_deadline: parsed.data.promisedDeadline,
  });
  if (error) {
    if (error.message.includes('PROMISED_DEADLINE_REQUIRED')) return { error: 'Enter a deadline for the promised document.' };
    if (error.message.includes('PROMISED_DEADLINE_TOO_FAR')) return { error: 'The deadline must be within 30 days.' };
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to update this checklist.' };
    return { error: 'Could not save the document status.' };
  }

  revalidatePath('/admissions/applications');
  return { error: null };
}

export type UploadDocumentState = { error: string | null };

// FR-B10: create_admission_document() reserves the metadata row (and
// therefore the exact storage_path) first; only then is the file itself
// uploaded to that path, so the admission_docs_insert_officer storage
// policy has a row to match against. If the upload itself fails,
// delete_admission_document() is the compensating rollback.
export async function uploadAdmissionDocument(_prev: UploadDocumentState, formData: FormData): Promise<UploadDocumentState> {
  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) return { error: 'Choose a file to upload.' };

  const parsed = uploadDocumentSchema.safeParse({
    applicationId: formData.get('applicationId'),
    docType: formData.get('docType'),
    bFormNo: formData.get('bFormNo') || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  // AC: rejected both client-side (the form checks this too) and
  // server-side — no object is stored either way.
  if (file.size > MAX_DOCUMENT_FILE_SIZE) return { error: 'Maximum file size 5 MB' };
  if (!ALLOWED_DOCUMENT_MIME_TYPES.includes(file.type as (typeof ALLOWED_DOCUMENT_MIME_TYPES)[number])) {
    return { error: 'Only JPEG, PNG, and PDF files are accepted.' };
  }
  if (!(await contentMatchesType(file))) return { error: 'That file is not really a JPEG, PNG or PDF.' };

  const ext = file.name.includes('.') ? file.name.split('.').pop()! : 'bin';
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('create_admission_document', {
    p_application_id: parsed.data.applicationId,
    p_doc_type: parsed.data.docType,
    p_file_size: file.size,
    p_mime_type: file.type,
    p_file_ext: ext,
    p_b_form_no: parsed.data.bFormNo || undefined,
  });
  if (error) {
    if (error.message.includes('chk_admission_document_bform')) return { error: 'B-Form number must be 13 digits, e.g. 42101-1234567-8.' };
    if (error.message.includes('FILE_TOO_LARGE')) return { error: 'Maximum file size 5 MB' };
    if (error.message.includes('UNSUPPORTED_FILE_TYPE')) return { error: 'Only JPEG, PNG, and PDF files are accepted.' };
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to upload documents.' };
    return { error: 'Could not start the upload.' };
  }

  const { document_id: documentId, storage_path: storagePath } = data as { document_id: string; storage_path: string };

  const { error: uploadError } = await supabase.storage
    .from('admission-docs')
    .upload(storagePath, file, { contentType: file.type, upsert: false });
  if (uploadError) {
    await supabase.rpc('delete_admission_document', { p_document_id: documentId });
    return { error: 'The file failed to upload. Please try again.' };
  }

  revalidatePath('/admissions/applications');
  return { error: null };
}

export async function verifyDocument(documentId: string): Promise<{ error: string | null }> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('verify_admission_document', { p_document_id: documentId });
  if (error) {
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to verify documents.' };
    return { error: 'Could not verify the document.' };
  }
  revalidatePath('/admissions/applications');
  return { error: null };
}

export type RejectDocumentState = { error: string | null };

export async function rejectDocument(_prev: RejectDocumentState, formData: FormData): Promise<RejectDocumentState> {
  const parsed = rejectDocumentSchema.safeParse({
    documentId: formData.get('documentId'),
    reason: formData.get('reason'),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('reject_admission_document', {
    p_document_id: parsed.data.documentId,
    p_reason: parsed.data.reason,
  });
  if (error) {
    if (error.message.includes('REASON_REQUIRED')) return { error: 'Enter a reason for rejecting this document.' };
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to reject documents.' };
    return { error: 'Could not reject the document.' };
  }
  revalidatePath('/admissions/applications');
  return { error: null };
}

export async function deleteDocument(documentId: string): Promise<{ error: string | null }> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('delete_admission_document', { p_document_id: documentId });
  if (error) {
    if (error.message.includes('FORBIDDEN')) return { error: 'Only a Principal can delete a verified document.' };
    return { error: 'Could not delete the document.' };
  }
  revalidatePath('/admissions/applications');
  return { error: null };
}

// AC: a signed URL is valid for 60 minutes, regardless of role.
export async function getDocumentSignedUrl(documentId: string): Promise<{ error: string | null; url: string | null }> {
  const supabase = await supabaseServer();
  const { data: doc, error: fetchError } = await supabase
    .from('admission_document')
    .select('storage_path')
    .eq('id', documentId)
    .single();
  if (fetchError || !doc) return { error: 'Document not found.', url: null };

  const { data, error } = await supabase.storage.from('admission-docs').createSignedUrl(doc.storage_path, 3600);
  if (error || !data) return { error: 'Could not generate a preview link.', url: null };
  return { error: null, url: data.signedUrl };
}

export type RecordAdmissionFeePaymentState = { error: string | null };

// FR-B17: record money against an accepted offer's admission fee.
// amountRupees converts to paisa only here, at the server-action
// boundary — record_admission_fee_payment() is bigint-paisa end to end.
export async function recordAdmissionFeePayment(
  _prev: RecordAdmissionFeePaymentState,
  formData: FormData
): Promise<RecordAdmissionFeePaymentState> {
  const parsed = recordAdmissionFeePaymentSchema.safeParse({
    offerId: formData.get('offerId'),
    amountRupees: formData.get('amountRupees'),
    mode: formData.get('mode'),
    referenceNo: formData.get('referenceNo') || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('record_admission_fee_payment', {
    p_offer_id: parsed.data.offerId,
    p_amount_paisa: Math.round(parsed.data.amountRupees * 100),
    p_mode: parsed.data.mode,
    p_reference_no: parsed.data.referenceNo,
  });
  if (error) {
    if (error.message.includes('OFFER_NOT_ACCEPTED')) return { error: 'The offer must be accepted before recording a payment.' };
    if (error.message.includes('COUNTER_SESSION_REQUIRED')) return { error: 'No cash counter shift is open. Open one under Fees, then Cash Counter, before taking cash, or record a bank transfer or cheque instead.' };
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to record admission fee payments.' };
    return { error: 'Could not record the payment.' };
  }

  revalidatePath('/admissions/applications');
  return { error: null };
}

export async function reconcileAdmissionFeePayment(paymentId: string): Promise<{ error: string | null }> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('reconcile_admission_fee_payment', { p_payment_id: paymentId });
  if (error) {
    if (error.message.includes('PAYMENT_NOT_RECONCILABLE')) return { error: 'This payment is already reconciled.' };
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to reconcile payments.' };
    return { error: 'Could not reconcile the payment.' };
  }
  revalidatePath('/admissions/applications');
  return { error: null };
}

export type WaiveAdmissionFeeState = { error: string | null };

export async function waiveAdmissionFee(_prev: WaiveAdmissionFeeState, formData: FormData): Promise<WaiveAdmissionFeeState> {
  const parsed = waiveAdmissionFeeSchema.safeParse({
    offerId: formData.get('offerId'),
    reason: formData.get('reason'),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('waive_admission_fee', {
    p_offer_id: parsed.data.offerId,
    p_reason: parsed.data.reason,
  });
  if (error) {
    if (error.message.includes('OFFER_NOT_ACCEPTED')) return { error: 'The offer must be accepted before waiving its fee.' };
    if (error.message.includes('FORBIDDEN')) return { error: 'Only an Owner or Principal can waive the admission fee.' };
    return { error: 'Could not record the waiver.' };
  }

  revalidatePath('/admissions/applications');
  return { error: null };
}

export type EnrolFromOfferState = { error: string | null; grNumber: string | null };

// FR-B17: the gate itself. fn_enrol_from_offer() checks the fee is fully
// covered (or waived) and creates the student/GR/enrolment/ledger rows
// atomically — this action only shapes the client-facing error.
export async function enrolFromOffer(_prev: EnrolFromOfferState, formData: FormData): Promise<EnrolFromOfferState> {
  const parsed = enrolFromOfferSchema.safeParse({
    offerId: formData.get('offerId'),
    sectionId: formData.get('sectionId'),
    gender: formData.get('gender'),
    paymentId: formData.get('paymentId') || undefined,
    waiverId: formData.get('waiverId') || undefined,
    guardianRelationship: formData.get('guardianRelationship') || undefined,
    fatherNameEn: formData.get('fatherNameEn')?.toString().trim() || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error), grNumber: null };

  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('fn_enrol_from_offer', {
    p_offer_id: parsed.data.offerId,
    p_gender: parsed.data.gender,
    p_section_id: parsed.data.sectionId,
    p_payment_id: parsed.data.paymentId,
    p_waiver_id: parsed.data.waiverId,
    p_guardian_relationship: parsed.data.guardianRelationship,
    p_father_name_en: parsed.data.fatherNameEn,
  });
  if (error) {
    if (error.message.startsWith('OUTSTANDING_BALANCE:')) return { error: `Outstanding PKR ${error.message.split(':')[1]}.`, grNumber: null };
    if (error.message.includes('PAYMENT_NOT_RECONCILED'))
      return { error: 'This payment has not been reconciled against the bank statement yet.', grNumber: null };
    if (error.message.includes('PAYMENT_ALREADY_CONSUMED') || error.message.includes('WAIVER_ALREADY_CONSUMED'))
      return { error: 'This payment or waiver has already been used to enrol a student.', grNumber: null };
    if (error.message.includes('SECTION_REQUIRED')) return { error: 'Choose a section.', grNumber: null };
    if (error.message.includes('FORBIDDEN')) return { error: 'You do not have permission to enrol students.', grNumber: null };
    if (error.message.includes('chk_dob_reasonable'))
      return { error: 'Student date of birth is outside the allowed range (must not be in the future and under 32 years).', grNumber: null };
    if (error.message.includes('BFORM_INVALID_FORMAT'))
      return { error: 'Invalid B-Form number format (must be 13 digits).', grNumber: null };
    if (error.message.includes('BFORM_DUPLICATE'))
      return { error: 'A student with this B-Form number is already enrolled.', grNumber: null };
    return { error: error.message || 'Could not enrol the student.', grNumber: null };
  }

  const enrolled = data as { gr_number: string; enrolment_id?: string; is_replay?: boolean } | null;

  revalidatePath('/admissions/applications');
  revalidatePath('/students');
  return { error: null, grNumber: enrolled?.gr_number ?? null };
}

export type QuickAdmissionState = {
  error: string | null;
  /** A message for each field that is wrong, all at once (audit UX-08). */
  fieldErrors?: FieldErrors;
  grNumber: string | null;
  studentId: string | null;
  applicationNo: string | null;
  receiptNo: string | null;
};

export async function quickAdmission(
  _prev: QuickAdmissionState,
  formData: FormData
): Promise<QuickAdmissionState> {
  const campusId = formData.get('campusId')?.toString() || '';
  const sessionId = formData.get('sessionId')?.toString() || '';
  const childName = formData.get('childName')?.toString() || '';
  const dob = formData.get('dob')?.toString() || '';
  const gender = (formData.get('gender')?.toString() as 'male' | 'female' | 'other') || 'male';
  const classLevelId = formData.get('classLevelId')?.toString() || '';
  const sectionId = formData.get('sectionId')?.toString() || '';
  const parentName = formData.get('parentName')?.toString() || '';
  const phone = formData.get('phone')?.toString() || '';
  // Read as text, digit by digit: "12abc" is refused instead of being taken as 12.
  const admissionFeePaisa = parseOptionalRupees(formData.get('admissionFee')?.toString());
  const paymentMode = formData.get('paymentMode')?.toString() || 'cash';
  const rawReceipt = formData.get('paymentReference')?.toString()?.trim();
  const paymentReference = rawReceipt || undefined;
  const bFormNo = formData.get('bFormNo')?.toString() || undefined;
  const fatherNameEn = formData.get('fatherNameEn')?.toString().trim() || undefined;
  // Who the adult at the desk is. An older form that does not say leaves the database to work it
  // out from the names, as before.
  const rawRelationship = formData.get('guardianRelationship')?.toString() || '';
  const guardianRelationship = (GUARDIAN_RELATIONSHIPS as readonly string[]).includes(rawRelationship)
    ? (rawRelationship as (typeof GUARDIAN_RELATIONSHIPS)[number])
    : undefined;
  // Only the documents the officer ticked as seen. Anything required and not in this list is
  // recorded as promised by documentsDue, never as verified.
  const documentsSeen = formData
    .getAll('documentsSeen')
    .map((d) => d.toString())
    .filter((d): d is (typeof DOCUMENT_TYPES)[number] => (DOCUMENT_TYPES as readonly string[]).includes(d));
  const rawDue = formData.get('documentsDue')?.toString() || '';
  const documentsDue = /^\d{4}-\d{2}-\d{2}$/.test(rawDue) ? rawDue : undefined;

  // Every problem at once, each under its own field (audit UX-08); the first is also the form's message.
  const problems: FieldErrors = {};
  if (admissionFeePaisa === null) problems.admissionFee = 'Enter the admission fee as a plain number, for example 5000.';
  if (!childName.trim()) problems.childName = "Child's name is required.";
  if (!dob) problems.dob = 'Date of birth is required.';
  if (!classLevelId) problems.classLevelId = 'Please choose a class.';
  if (!sectionId) problems.sectionId = 'Please choose a section.';
  if (!parentName.trim()) problems.parentName = 'Parent name is required.';
  if (guardianRelationship && guardianRelationship !== 'father' && !fatherNameEn) problems.fatherNameEn = "Enter the father's name.";
  if (!phone.trim()) problems.phone = 'Phone number is required.';
  // An unreadable number used to admit the child with no guardian at all, and the fee still taken.
  else if (!toPkMobile(phone)) problems.phone = 'Enter a Pakistani mobile number, e.g. 0300 1234567.';
  const firstProblem = Object.values(problems)[0];
  if (firstProblem || admissionFeePaisa === null) return { error: firstProblem ?? 'Enter the admission fee as a plain number, for example 5000.', grNumber: null, studentId: null, applicationNo: null, receiptNo: null, fieldErrors: problems };

  const supabase = await supabaseServer();
  // A double-submitted form admitted the same child twice and took the admission fee twice.
  const { data: same } = await supabase
    .from('student')
    .select('gr_number')
    .ilike('name_en', childName.trim().replace(/[%_\\]/g, '\\$&'))
    .eq('dob', dob)
    .is('deleted_at', null)
    .limit(1)
    .maybeSingle();
  if (same)
    return {
      error: `${childName.trim()}, born ${dob}, is already on the register as ${same.gr_number}. Open that student instead of admitting again.`,
      grNumber: null,
      studentId: null,
      applicationNo: null,
      receiptNo: null,
    };
  const { data, error } = await supabase.rpc('fn_quick_admission', {
    p_campus_id: campusId,
    p_session_id: sessionId,
    p_child_name: childName.trim(),
    p_dob: dob,
    p_gender: gender,
    p_class_level_id: classLevelId,
    p_section_id: sectionId,
    p_parent_name: parentName.trim(),
    p_phone: phone.trim(),
    p_admission_fee: admissionFeePaisa / 100,
    p_payment_mode: paymentMode,
    p_payment_reference: paymentReference,
    p_b_form_no: bFormNo,
    p_father_name_en: fatherNameEn,
    p_guardian_relationship: guardianRelationship,
    p_documents_seen: documentsSeen,
    p_documents_due: documentsDue,
  });

  if (error) {
    if (error.message.includes('FORBIDDEN'))
      return { error: 'You do not have permission to admit students.', grNumber: null, studentId: null, applicationNo: null, receiptNo: null };
    if (error.message.includes('chk_dob_reasonable'))
      return { error: 'Student date of birth is outside allowed range (must not be in future and under 32 years).', grNumber: null, studentId: null, applicationNo: null, receiptNo: null };
    if (error.message.includes('BFORM_INVALID_FORMAT'))
      return { error: 'Invalid B-Form format (13 digits required).', grNumber: null, studentId: null, applicationNo: null, receiptNo: null };
    if (error.message.includes('COUNTER_SESSION_REQUIRED'))
      return { error: 'No cash counter shift is open. Open one under Fees, then Cash Counter, before taking cash, or record a bank transfer or cheque instead.', grNumber: null, studentId: null, applicationNo: null, receiptNo: null };
    if (error.message.includes('BFORM_DUPLICATE'))
      return { error: 'A student with this B-Form is already enrolled.', grNumber: null, studentId: null, applicationNo: null, receiptNo: null };
    if (error.message.includes('DOCUMENTS_DUE_OUT_OF_RANGE'))
      return { error: 'The date for the remaining documents must be between today and 30 days from now.', grNumber: null, studentId: null, applicationNo: null, receiptNo: null };
    return { error: error.message || 'Could not complete quick admission.', grNumber: null, studentId: null, applicationNo: null, receiptNo: null };
  }

  revalidatePath('/admissions/walk-in');
  revalidatePath('/admissions/enquiries');
  revalidatePath('/admissions/applications');
  revalidatePath('/students');

  const res = data as unknown as { gr_number: string; student_id: string; application_id: string; receipt_no: string | null } | null;
  const { data: app } = res?.application_id
    ? await supabase.from('admission_application').select('application_no').eq('id', res.application_id).maybeSingle()
    : { data: null };
  return {
    error: null,
    grNumber: res?.gr_number ?? null,
    studentId: res?.student_id ?? null,
    applicationNo: app?.application_no ?? null,
    receiptNo: res?.receipt_no ?? null,
  };
}

export async function extendOffer(offerId: string, newExpiry: string, reason: string): Promise<{ error: string | null; fieldErrors?: FieldErrors }> {
  // Both problems at once, each under its own field (audit UX-08).
  const problems: FieldErrors = {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(newExpiry)) problems.newExpiry = 'Choose the new expiry date.';
  else if (newExpiry < new Date().toISOString().slice(0, 10)) problems.newExpiry = 'The new expiry date must be in the future.';
  if (reason.trim().length < 3) problems.reason = 'Give a reason for the extension.';
  const firstProblem = Object.values(problems)[0];
  if (firstProblem) return { error: firstProblem, fieldErrors: problems };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('fn_extend_offer', {
    p_offer_id: offerId,
    p_new_expires_at: new Date(`${newExpiry}T23:59:59+05:00`).toISOString(),
    p_reason: reason.trim(),
  });
  if (error) {
    if (error.message.includes('OFFER_NOT_EXTENDABLE')) return { error: 'Only an open offer can be extended.' };
    if (error.message.includes('FORBIDDEN')) return { error: 'Only the Owner, or a Principal of this campus, can extend an offer.' };
    if (error.message.includes('OFFER_EXPIRY_INVALID')) return { error: 'The new expiry date must be in the future and no more than 180 days away.' };
    return { error: 'Could not extend the offer.' };
  }
  revalidatePath('/admissions/applications');
  return { error: null };
}

export async function reinstateOffer(offerId: string): Promise<{ error: string | null }> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('fn_reinstate_offer', { p_offer_id: offerId });
  if (error) {
    if (error.message.includes('NO_SEATS_AVAILABLE')) return { error: 'No seats are free in this class to reinstate the offer.' };
    if (error.message.includes('OFFER_NOT_LAPSED')) return { error: 'Only a lapsed offer can be reinstated.' };
    if (error.message.includes('FORBIDDEN')) return { error: 'Only the principal or owner can reinstate an offer.' };
    return { error: 'Could not reinstate the offer.' };
  }
  revalidatePath('/admissions/applications');
  return { error: null };
}

export type CloseApplicationState = { error: string | null; feeReceivedRupees: number };

// Audit ACAD-13: an application can end by the school's decision (rejected) or the family's
// (withdrawn). Who may do it, at which stage, and what is released with it (the offer's seat, the
// waitlist place, the interview and test seat still to come) is decided in the database.
async function closeApplication(kind: 'reject' | 'withdraw', applicationId: string, reason: string): Promise<CloseApplicationState> {
  const parsed = closeApplicationSchema.safeParse({ applicationId, reason });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error), feeReceivedRupees: 0 };

  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc(kind === 'reject' ? 'reject_application' : 'withdraw_application', {
    p_application_id: parsed.data.applicationId,
    p_reason: parsed.data.reason,
  });
  if (error) {
    const fail = (message: string): CloseApplicationState => ({ error: message, feeReceivedRupees: 0 });
    if (error.message.includes('REASON_REQUIRED')) return fail('Give a reason.');
    if (error.message.includes('OFFER_ALREADY_MADE'))
      return fail("An offer has already been made. Record the family's answer on the offer, or withdraw the application.");
    if (error.message.includes('APPLICATION_ALREADY_ENROLLED'))
      return fail('This child is already enrolled. Withdraw the student from the student profile instead.');
    if (error.message.includes('APPLICATION_ALREADY_CLOSED')) return fail('This application is already closed.');
    if (error.message.includes('APPLICATION_NOT_FOUND')) return fail('Application not found.');
    if (error.message.includes('FORBIDDEN'))
      return fail(`You do not have permission to ${kind} applications at this campus.`);
    return fail(`Could not ${kind} the application.`);
  }

  revalidatePath('/admissions/applications');
  revalidatePath('/admissions/interviews');
  revalidatePath('/admissions/test-sittings');
  const result = data as { fee_received_paisa?: number } | null;
  return { error: null, feeReceivedRupees: Math.round(result?.fee_received_paisa ?? 0) / 100 };
}

export async function rejectApplication(applicationId: string, reason: string): Promise<CloseApplicationState> {
  return closeApplication('reject', applicationId, reason);
}

export async function withdrawApplication(applicationId: string, reason: string): Promise<CloseApplicationState> {
  return closeApplication('withdraw', applicationId, reason);
}
