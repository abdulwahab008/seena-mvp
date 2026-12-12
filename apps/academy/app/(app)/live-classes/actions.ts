'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { supabaseServer } from '@/lib/supabase/server';
import { unexpected } from '@/lib/observability/unexpected';
import { withFieldErrors } from '@/lib/field-errors';

function message(m: string) {
  if (m.includes('FORBIDDEN')) return 'You cannot schedule or cancel classes for that section.';
  if (m.includes('live_class_meeting_url_check')) return 'The meeting link must start with https://';
  if (m.includes('live_class_duration_min_check')) return 'A class lasts 5 to 240 minutes.';
  if (m.includes('START_IN_PAST')) return 'The start time has already passed.';
  if (m.includes('LIVE_CLASS_DUPLICATE')) return 'This class is already scheduled at that time.';
  return unexpected(m, 'live-classes', 'Something went wrong. Try again.');
}

const schema = z.object({
  sectionId: z.string().uuid('Choose a section'),
  subjectId: z.string().uuid().or(z.literal('')),
  title: z.string().trim().min(1, 'Enter a title').max(150, 'Keep the title under 150 characters'),
  startsAt: z.string().datetime({ offset: true, message: 'Choose when the class starts' }),
  durationMin: z.coerce.number({ message: 'Enter the length in minutes' }).int().min(5, 'A class lasts 5 to 240 minutes').max(240, 'A class lasts 5 to 240 minutes'),
  meetingUrl: z.string().trim().url('Paste the meeting link').startsWith('https://', 'The link must start with https://'),
});

export async function scheduleLiveClass(input: unknown): Promise<{ error: string | null }> {
  const p = schema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? 'Check the form.', ...withFieldErrors(p.error) };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('schedule_live_class', {
    p_section_id: p.data.sectionId, p_subject_id: p.data.subjectId || undefined, p_title: p.data.title,
    p_starts_at: p.data.startsAt, p_duration_min: p.data.durationMin, p_meeting_url: p.data.meetingUrl,
  });
  if (error) return { error: message(error.message) };
  revalidatePath('/live-classes');
  return { error: null };
}

export async function cancelLiveClass(id: string): Promise<{ error: string | null }> {
  if (!z.string().uuid().safeParse(id).success) return { error: 'Invalid class.' };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('cancel_live_class', { p_id: id });
  if (error) return { error: message(error.message) };
  revalidatePath('/live-classes');
  return { error: null };
}
