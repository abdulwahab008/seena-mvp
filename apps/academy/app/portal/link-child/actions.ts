'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { supabaseServer } from '@/lib/supabase/server';
import { guardianClaimSchema } from '@/lib/validation/accounts';
import { unexpected } from '@/lib/observability/unexpected';
import { getLang } from '@/lib/i18n/server';
import { t } from '@/lib/i18n/messages';

const siblingSchema = guardianClaimSchema.pick({ grNumber: true, cnicLast6: true });
export type LinkChildInput = z.input<typeof siblingSchema>;
const resultSchema = z.object({ status: z.enum(['linked', 'not_found', 'locked', 'blocked']) });

export type LinkChildState = { error: string | null; linked: boolean };

export async function linkAnotherChild(input: LinkChildInput): Promise<LinkChildState> {
  const lang = await getLang();
  const parsed = siblingSchema.safeParse(input);
  if (!parsed.success) return { error: t(lang, 'link.errNoMatch'), linked: false };

  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('claim_additional_student', {
    p_gr_no: parsed.data.grNumber,
    p_cnic_last6: parsed.data.cnicLast6,
  });
  const result = resultSchema.safeParse(data);
  if (error || !result.success) return { error: unexpected(error ?? 'claim_additional_student answered in a shape the page does not know', 'portal/link-child', t(lang, 'common.tryAgain')), linked: false };

  if (result.data.status === 'locked') return { error: t(lang, 'link.errLocked'), linked: false };
  if (result.data.status === 'blocked') return { error: t(lang, 'link.errBlocked'), linked: false };
  if (result.data.status === 'not_found') return { error: t(lang, 'link.errNoMatch'), linked: false };

  revalidatePath('/portal', 'layout');
  return { error: null, linked: true };
}
