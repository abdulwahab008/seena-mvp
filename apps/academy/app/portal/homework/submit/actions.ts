'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { supabaseServer, supabaseServiceRole } from '@/lib/supabase/server';
import { sniffMime } from '@/lib/uploads/sniff';
import { unexpected } from '@/lib/observability/unexpected';
import { withFieldErrors } from '@/lib/field-errors';
import { getLang } from '@/lib/i18n/server';
import { t, type Lang } from '@/lib/i18n/messages';

const MAX_FILES = 5;
const MAX_BYTES = 5 * 1024 * 1024;

export type SubmitResult = { error: string | null; done?: { version: number; isLate: boolean; lateByMinutes: number } };

// In the reader's language (the parent's in the portal, the student's on the student pages).
function mapError(lang: Lang, message: string): string {
  if (message.includes('SUBMISSION_CHECKED')) return t(lang, 'hw.err.checked');
  if (message.includes('TEXT_TOO_LONG')) return t(lang, 'hw.form.textTooLong');
  if (message.includes('FILE_EXCEEDS_5MB')) return t(lang, 'hw.err.fileTooBig');
  if (message.includes('MAX_5_FILES')) return t(lang, 'hw.form.tooManyFiles');
  if (message.includes('EMPTY_SUBMISSION')) return t(lang, 'hw.err.empty');
  if (message.includes('FORBIDDEN') || message.includes('42501')) return t(lang, 'hw.err.forbidden');
  return unexpected(message, 'portal/homework/submit', t(lang, 'common.tryAgain'));
}

export async function submitHomework(formData: FormData): Promise<SubmitResult> {
  const lang = await getLang();
  const ids = z.object({ homeworkId: z.string().uuid(), enrolmentId: z.string().uuid(), text: z.string().max(2000, t(lang, 'hw.form.textTooLong')).optional() }).safeParse({
    homeworkId: formData.get('homeworkId'),
    enrolmentId: formData.get('enrolmentId'),
    text: (formData.get('text') as string | null) || undefined,
  });
  if (!ids.success) return { error: ids.error.issues[0]?.message ?? t(lang, 'common.tryAgain'), ...withFieldErrors(ids.error) };
  const files = formData.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length > MAX_FILES) return { error: t(lang, 'hw.form.tooManyFiles') };

  const prepared: { file: File; bytes: Uint8Array; mime: NonNullable<ReturnType<typeof sniffMime>> }[] = [];
  for (const file of files) {
    if (file.size > MAX_BYTES) return { error: t(lang, 'hw.form.fileTooBig', { name: file.name }) };
    const bytes = new Uint8Array(await file.arrayBuffer());
    const mime = sniffMime(bytes);
    if (!mime) return { error: t(lang, 'hw.err.fileType', { name: file.name }) };
    prepared.push({ file, bytes, mime });
  }

  const supabase = await supabaseServer();
  const { data: submissionId, error: beginError } = await supabase.rpc('begin_submission', { p_homework_id: ids.data.homeworkId, p_enrolment_id: ids.data.enrolmentId, p_text: ids.data.text });
  if (beginError || !submissionId) return { error: mapError(lang, beginError?.message ?? '') };

  const service = supabaseServiceRole();
  for (const p of prepared) {
    const { data, error } = await supabase.rpc('add_submission_file', { p_submission_id: submissionId, p_filename: p.file.name, p_mime_type: p.mime, p_size_bytes: p.file.size });
    if (error) return { error: mapError(lang, error.message) };
    const meta = z.object({ file_id: z.string().uuid(), storage_path: z.string() }).parse(data);
    const { error: uploadError } = await service.storage.from('homework-submissions').upload(meta.storage_path, p.bytes, { contentType: p.mime });
    if (uploadError) {
      await supabase.rpc('remove_submission_file', { p_file_id: meta.file_id });
      return { error: t(lang, 'hw.err.upload') };
    }
  }

  const { data: result, error: finalizeError } = await supabase.rpc('finalize_submission', { p_submission_id: submissionId });
  if (finalizeError) return { error: mapError(lang, finalizeError.message) };
  const r = z.object({ version: z.number(), is_late: z.boolean(), late_by_minutes: z.number() }).parse(result);
  revalidatePath('/portal/homework/submit');
  return { error: null, done: { version: r.version, isLate: r.is_late, lateByMinutes: r.late_by_minutes } };
}
