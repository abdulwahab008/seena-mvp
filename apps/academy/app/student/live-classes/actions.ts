'use server';

import { z } from 'zod';
import { supabaseServer } from '@/lib/supabase/server';
import { getLang } from '@/lib/i18n/server';
import { t } from '@/lib/i18n/messages';

export async function joinLiveClass(id: string): Promise<{ error: string | null; url?: string }> {
  // In the student's own language, like the page.
  const lang = await getLang();
  if (!z.string().uuid().safeParse(id).success) return { error: t(lang, 'student.live.unavailable') };
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('join_live_class', { p_id: id });
  if (error) {
    if (error.message.includes('CLASS_NOT_OPEN')) return { error: t(lang, 'student.live.notOpen') };
    if (error.message.includes('CLASS_CANCELLED')) return { error: t(lang, 'student.live.wasCancelled') };
    return { error: t(lang, 'student.live.unavailable') };
  }
  return { error: null, url: data as string };
}
