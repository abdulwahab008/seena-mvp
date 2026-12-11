'use server';

import { supabaseServer } from '@/lib/supabase/server';

const BUCKETS = ['transport-documents', 'hostel-visitor-photos', 'consent-evidence', 'circulars', 'expense-attachments'] as const;
export type UploadFirstBucket = (typeof BUCKETS)[number];

/**
 * Hands back a file that was uploaded for a record that was then not saved, so it is deleted
 * instead of staying in storage with nothing pointing at it.
 *
 * Call it when the save after an upload fails, or when the person takes the file off the form
 * before saving. The database decides whether anything happens: it acts only on a file the
 * signed-in person uploaded themselves, in their own school's folder, that no record refers to
 * (public.discard_unused_upload). Never throws: a clean-up that fails must not hide the error
 * the person is about to be shown.
 */
export async function discardUnusedUpload(bucket: UploadFirstBucket, path: string | null | undefined): Promise<void> {
  if (!path || !BUCKETS.includes(bucket)) return;
  try {
    const supabase = await supabaseServer();
    await supabase.rpc('discard_unused_upload', { p_bucket: bucket, p_path: path });
  } catch {
    // Nothing to do: the file stays, as it did before this clean-up existed.
  }
}
