'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { supabaseServer } from '@/lib/supabase/server';
import { unexpected } from '@/lib/observability/unexpected';
import { withFieldErrors } from '@/lib/field-errors';

function message(m: string) {
  if (m.includes('FORBIDDEN')) return 'Only the Principal or owner can build the timetable.';
  if (m.includes('VERSION_IMMUTABLE')) return 'Only a draft timetable can be changed.';
  if (m.includes('SECTION_SHIFT_MISMATCH')) return "This class is in the other shift. Open that shift's timetable to fill it.";
  if (m.includes('NO_BELL_TEMPLATE')) return 'Set a default bell template for this campus and shift first.';
  if (m.includes('SAME_SECTION')) return 'Choose a different section to copy from.';
  return unexpected(m, 'academic-setup/timetable/autofill-actions', 'Something went wrong. Try again.');
}

const ids = z.object({ versionId: z.string().uuid(), sectionId: z.string().uuid() });

type Unplaced = { subject: string; missing: number; reason: 'not_approved' | 'class_full' | 'teacher_busy' | 'no_period' };

const REASON: Record<Unplaced['reason'], string> = {
  not_approved: 'the teacher is not set to teach it',
  class_full: 'the class has no free periods left',
  teacher_busy: 'the teacher is busy in the free periods',
  no_period: 'no free period fits',
};

export async function autofillSection(
  versionId: string,
  sectionId: string,
): Promise<{ error: string | null; placed?: number; teachersAdded?: number; short?: string }> {
  const p = ids.safeParse({ versionId, sectionId });
  if (!p.success) return { error: 'Choose a timetable and section.' };
  const supabase = await supabaseServer();
  const added = await supabase.rpc('fill_missing_teachers', { p_version_id: versionId, p_section_id: sectionId });
  if (added.error) return { error: message(added.error.message) };
  const { data, error } = await supabase.rpc('autofill_section_timetable', { p_version_id: versionId, p_section_id: sectionId });
  if (error) return { error: message(error.message) };
  revalidatePath('/academic-setup/timetable');
  const r = data as { placed: number; unplaced: Unplaced[] };
  return { error: null, placed: r.placed, teachersAdded: added.data, short: r.unplaced.map((u) => `${u.subject} ${u.missing} short (${REASON[u.reason]})`).join(', ') };
}

export async function copySection(versionId: string, fromSectionId: string, toSectionId: string): Promise<{ error: string | null; copied?: number; skipped?: number }> {
  const p = ids.extend({ fromSectionId: z.string().uuid('Choose a section to copy from') }).safeParse({ versionId, sectionId: toSectionId, fromSectionId });
  if (!p.success) return { error: p.error.issues[0]?.message ?? 'Choose a section.', ...withFieldErrors(p.error) };
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('copy_section_timetable', { p_version_id: versionId, p_from_section_id: fromSectionId, p_to_section_id: toSectionId });
  if (error) return { error: message(error.message) };
  revalidatePath('/academic-setup/timetable');
  const r = data as { copied: number; skipped: number };
  return { error: null, copied: r.copied, skipped: r.skipped };
}

/** Empties a draft timetable: one class, or every class when sectionId is null. */
export async function clearTimetable(versionId: string, sectionId: string | null): Promise<{ error: string | null; cleared?: number }> {
  const p = z.object({ versionId: z.string().uuid(), sectionId: z.string().uuid().nullable() }).safeParse({ versionId, sectionId });
  if (!p.success) return { error: 'Choose a timetable.' };
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('clear_section_timetable', { p_version_id: versionId, p_section_id: sectionId ?? undefined });
  if (error) return { error: message(error.message) };
  revalidatePath('/academic-setup/timetable');
  return { error: null, cleared: data as number };
}

/** Section ids in the order "Fill all" should take them: classes whose teachers are busiest first. */
export async function fillOrder(versionId: string): Promise<string[]> {
  const supabase = await supabaseServer();
  const { data } = await supabase.rpc('autofill_section_order', { p_version_id: versionId });
  return (data ?? []).map((r) => r.section_id);
}
