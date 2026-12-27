import { cache } from 'react';
import { supabaseServer } from '@/lib/supabase/server';
import { isLang, type Lang } from './messages';

// The preference lives on the person's own row, so it follows them across
// devices and logins.
//
// Asked once per page load: the portal frame, the page and the "no child" notice all need it, and
// without `cache` each of them made its own trip to the database.
export const getLang = cache(async (): Promise<Lang> => {
  const supabase = await supabaseServer();
  const { data } = await supabase.rpc('get_preferred_language');
  return isLang(data) ? data : 'en';
});
