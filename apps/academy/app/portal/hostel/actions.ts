'use server';

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { messOffSchema } from '@/lib/validation/common';
import { parseValues, rpcError, type ActionResult } from '@/lib/transport/rpc';
import { getLang } from '@/lib/i18n/server';
import { t, type Lang } from '@/lib/i18n/messages';

// In the parent's language, like the page.
const messages = (lang: Lang) => ({
  MESS_OFF_OVERLAP: t(lang, 'hostel.errOverlap'),
  NOTICE_PERIOD_NOT_MET: t(lang, 'hostel.errNotice'),
  NOT_A_BOARDER: t(lang, 'hostel.errNotBoarder'),
  SPAN_INVALID: t(lang, 'hostel.errSpan'),
  FORBIDDEN: t(lang, 'common.cannotRequest'),
});

export async function requestMessOff(values: Record<string, string>): Promise<ActionResult> {
  const lang = await getLang();
  const p = parseValues(messOffSchema, values);
  if (!p.ok) {
    // The check is shared with the office and worded in English; the parent gets their own words.
    const wordsFor = (name: string) => (name === 'reason' ? 'common.max300' : name === 'from' || name === 'to' ? 'hostel.errDates' : 'common.chooseChild');
    const fieldErrors = Object.fromEntries(Object.keys(p.fieldErrors ?? {}).map((name) => [name, t(lang, wordsFor(name))]));
    return { error: Object.values(fieldErrors)[0] ?? t(lang, 'hostel.errDates'), fieldErrors };
  }
  if (!p.data.studentId) return { error: t(lang, 'common.chooseChild') };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('request_mess_off', { p_student_id: p.data.studentId, p_from: p.data.from, p_to: p.data.to, p_reason: p.data.reason });
  if (error) return { error: rpcError(error.message, messages(lang)) };
  revalidatePath('/portal/hostel');
  return { error: null, message: t(lang, 'common.requestSent') };
}
