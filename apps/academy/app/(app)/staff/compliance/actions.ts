'use server';

import { revalidatePath } from 'next/cache';
import { complianceDocumentSchema, documentPolicySchema, renewDocumentSchema } from '@/lib/validation/staff';
import { supabaseServer, supabaseServiceRole } from '@/lib/supabase/server';
import { contentMatchesType } from '@/lib/uploads/sniff';
import { unexpected } from '@/lib/observability/unexpected';
import { invalid } from '@/lib/rpc-action';
import type { SpecResult } from '@/components/spec-form';
import { withFieldErrors } from '@/lib/field-errors';

export type ActionState = { error: string | null; message?: string | null };

const STAFF_DOC_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' };

function mapError(message: string): string {
  if (message.includes('FORBIDDEN')) return 'Only HR can change compliance documents.';
  if (message.includes('STAFF_NOT_FOUND')) return 'That staff member has no login yet, so a document cannot be filed against them.';
  if (message.includes('DOCUMENT_TYPE_UNKNOWN')) return 'That document type is not configured for your school.';
  if (message.includes('DOCUMENT_NOT_FOUND')) return 'Document not found.';
  if (message.includes('FILE_PATH_INVALID')) return 'The file could not be filed against this member of staff. Please try again.';
  return unexpected(message, 'staff/compliance');
}

// FR-D06: file a mandatory-paperwork document (police verification, medical
// certificate...) with its expiry date, optionally with the scan attached.
export async function addComplianceDocument(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = complianceDocumentSchema.safeParse({
    staffUserId: formData.get('staffUserId'),
    documentType: formData.get('documentType'),
    expiresOn: formData.get('expiresOn'),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const file = formData.get('document');
  let storagePath: string | undefined;
  const admin = supabaseServiceRole();
  if (file && file instanceof File && file.size > 0) {
    if (!['image/jpeg', 'image/png', 'application/pdf'].includes(file.type)) return { error: 'Only PDF, JPEG, and PNG files are accepted.' };
    if (!(await contentMatchesType(file))) return { error: 'That file is not really a JPEG, PNG or PDF.' };
    if (file.size > 10 * 1024 * 1024) return { error: 'Document must be less than 10 MB.' };
    // The file is written with the server's own key, which no storage rule limits, so the
    // database is asked whether this person may file it before anything is written.
    const { data: folder, error: folderError } = await supabase.rpc('staff_document_folder', { p_staff_id: parsed.data.staffUserId, p_compliance: true });
    if (folderError || !folder) return { error: mapError(folderError?.message ?? 'FORBIDDEN') };
    storagePath = `${folder}/${crypto.randomUUID()}.${STAFF_DOC_EXT[file.type] ?? 'pdf'}`;
    const { error: uploadError } = await admin.storage.from('staff-docs').upload(storagePath, file, { contentType: file.type, upsert: false });
    if (uploadError) return { error: 'Failed to upload the document file. Please try again.' };
  }

  const { error } = await supabase.rpc('add_staff_compliance_document', {
    p_staff_id: parsed.data.staffUserId,
    p_document_type: parsed.data.documentType,
    p_expires_on: parsed.data.expiresOn,
    p_storage_path: storagePath,
  });
  if (error) {
    if (storagePath) await admin.storage.from('staff-docs').remove([storagePath]);
    return { error: mapError(error.message) };
  }
  revalidatePath('/staff/compliance');
  return { error: null, message: 'Document recorded.' };
}

// Renewal: the same document gets its new expiry; compliance recovers at once
// and the reminder thresholds are re-armed for the new date.
export async function renewDocument(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const parsed = renewDocumentSchema.safeParse({ documentId: formData.get('documentId'), expiresOn: formData.get('expiresOn') });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_staff_document_expiry', { p_document_id: parsed.data.documentId, p_expires_on: parsed.data.expiresOn });
  if (error) return { error: mapError(error.message) };
  revalidatePath('/staff/compliance');
  return { error: null, message: 'Expiry date updated.' };
}

export async function runExpiryCheck(): Promise<ActionState> {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('run_staff_document_expiry_check');
  if (error) return { error: mapError(error.message) };
  revalidatePath('/staff/compliance');
  return { error: null, message: `${data ?? 0} new reminder(s) generated.` };
}

export async function saveDocumentPolicy(values: Record<string, string>): Promise<SpecResult> {
  const p = documentPolicySchema.safeParse(values);
  if (!p.success) return invalid(p.error);
  const code =
    p.data.documentType === 'new'
      ? p.data.label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^[^a-z]+|_+$/g, '').slice(0, 40)
      : p.data.documentType;
  if (!/^[a-z][a-z0-9_]{1,39}$/.test(code)) return { error: 'Start the document name with a letter.' };
  const supabase = await supabaseServer();
  const { data: existing } = await supabase.from('document_type_policy').select('applies_to_contract_types').eq('document_type', code).maybeSingle();
  const { error } = await supabase.rpc('upsert_document_type_policy', {
    p_document_type: code,
    p_label: p.data.label,
    p_is_mandatory: p.data.mandatory === 'yes',
    p_contract_types: existing?.applies_to_contract_types ?? [],
  });
  if (error) return { error: mapError(error.message) };
  revalidatePath('/staff/compliance');
  return { error: null, message: 'Document rule saved.' };
}
