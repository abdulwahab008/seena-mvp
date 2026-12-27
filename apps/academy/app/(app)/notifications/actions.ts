'use server';

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';

export async function markAllNotificationsRead(): Promise<{ error: string | null; message?: string }> {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('mark_notifications_read');
  if (error) return { error: 'Could not update your notifications. Please try again.' };
  // The unread count lives in the shared header.
  revalidatePath('/', 'layout');
  return { error: null, message: 'All notifications marked as read.' };
}
