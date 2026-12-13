'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { supabaseServer } from '@/lib/supabase/server';
import { unexpected } from '@/lib/observability/unexpected';
import { withFieldErrors } from '@/lib/field-errors';

export type RemarkResult = { error: string | null };

function message(m: string): string {
  if (m.includes('FORBIDDEN')) {
    if (m.includes('students you teach')) return 'You can only write notes about students in classes you teach.';
    if (m.includes('approve')) return 'Only the principal can approve or send back notes.';
    if (m.includes('remark approval')) return 'Only the owner or principal can change this setting.';
    return 'You are not allowed to change this note.';
  }
  if (m.includes('already been moderated')) return 'This note has already been checked.';
  return unexpected(m, 'staff/remarks', 'Something went wrong. Try again.');
}

function done(): RemarkResult {
  revalidatePath('/staff/remarks');
  revalidatePath('/portal/remarks');
  return { error: null };
}

const noteSchema = z.object({
  body: z.string().trim().min(1, 'Write the note.').max(2000, 'Keep it under 2000 characters.'),
  language: z.enum(['en', 'ur']),
});

export async function submitRemark(input: unknown): Promise<RemarkResult> {
  const p = noteSchema.extend({ studentId: z.string().uuid('Choose a student.') }).safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? 'Check the note.', ...withFieldErrors(p.error) };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('submit_student_remark', { p_student_id: p.data.studentId, p_body: p.data.body, p_language: p.data.language });
  return error ? { error: message(error.message) } : done();
}

export async function editRemark(input: unknown): Promise<RemarkResult> {
  const p = noteSchema.extend({ remarkId: z.string().uuid() }).safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? 'Check the note.', ...withFieldErrors(p.error) };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('edit_student_remark', { p_remark_id: p.data.remarkId, p_body: p.data.body, p_language: p.data.language });
  return error ? { error: message(error.message) } : done();
}

export async function decideRemark(input: unknown): Promise<RemarkResult> {
  const p = z
    .object({ versionId: z.string().uuid(), action: z.enum(['approved', 'rejected']), reason: z.string().trim().max(500).optional() })
    .refine((v) => v.action === 'approved' || !!v.reason, { message: 'Tell the teacher why it is sent back.' })
    .safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? 'Check the reason.', ...withFieldErrors(p.error) };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('moderate_student_remark', { p_version_id: p.data.versionId, p_action: p.data.action, p_reason: p.data.reason });
  return error ? { error: message(error.message) } : done();
}

export async function setApproval(campusId: string, required: boolean): Promise<RemarkResult> {
  if (!z.string().uuid().safeParse(campusId).success) return { error: 'Choose a campus.' };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_remark_approval', { p_campus_id: campusId, p_required: required });
  return error ? { error: message(error.message) } : done();
}
