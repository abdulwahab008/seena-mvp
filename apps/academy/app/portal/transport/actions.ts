'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import type { SpecResult } from '@/components/spec-form';
import { invalid } from '@/lib/rpc-action';
import { getLang } from '@/lib/i18n/server';
import { t, type Lang } from '@/lib/i18n/messages';

// Messages in the parent's language, like the page.
const schemaFor = (lang: Lang) =>
  z.object({
    studentId: z.string().uuid(t(lang, 'common.chooseChild')),
    kind: z.enum(['start', 'stop', 'change_route', 'change_stop'], { message: t(lang, 'transport.request.errKind') }),
    note: z.string().trim().max(300, t(lang, 'common.max300')).optional(),
  });

export async function requestTransportChange(values: Record<string, string>): Promise<SpecResult> {
  const lang = await getLang();
  const parsed = schemaFor(lang).safeParse(values);
  if (!parsed.success) return invalid(parsed.error);
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('submit_transport_request', {
    p_student_id: parsed.data.studentId,
    p_kind: parsed.data.kind,
    p_note: parsed.data.note || undefined,
  });
  if (error) {
    if (error.message.includes('REQUEST_PENDING')) return { error: t(lang, 'transport.request.errPending') };
    if (error.message.includes('FORBIDDEN')) return { error: t(lang, 'common.cannotRequest') };
    return { error: t(lang, 'transport.request.errSend') };
  }
  revalidatePath('/portal/transport');
  return { error: null, message: t(lang, 'common.requestSent') };
}
