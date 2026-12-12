'use server';

import { revalidatePath } from 'next/cache';
import { recordConsentSchema } from '@/lib/validation/common';
import { supabaseServer } from '@/lib/supabase/server';
import { withFieldErrors } from '@/lib/field-errors';
import { getLang } from '@/lib/i18n/server';
import { t } from '@/lib/i18n/messages';

export type PortalConsentState = { error: string | null; effective?: boolean };

// The channel is forced to 'portal' here and again inside record_consent(),
// which also refuses to accept a guardian id the signed-in user does not
// own and refuses any evidence file from a parent — a guardian recording
// their own decision must not be able to manufacture a signed paper form.
export async function recordPortalConsent(_prev: PortalConsentState, formData: FormData): Promise<PortalConsentState> {
  const lang = await getLang();
  const parsed = recordConsentSchema.safeParse({
    studentId: formData.get('studentId'),
    purposeCode: formData.get('purposeCode'),
    guardianId: formData.get('guardianId'),
    decision: formData.get('decision'),
    channel: 'portal',
  });
  // The choices are buttons the page fills in, so a failed check is not something the parent typed.
  if (!parsed.success) return { error: t(lang, 'consent.errSave'), ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('record_consent', {
    p_student_id: parsed.data.studentId,
    p_purpose_code: parsed.data.purposeCode,
    p_guardian_id: parsed.data.guardianId,
    p_decision: parsed.data.decision,
    p_channel: 'portal',
  });
  if (error) {
    if (error.message.includes('GUARDIAN_NOT_LINKED')) return { error: t(lang, 'consent.errNotGuardian') };
    if (error.message.includes('FORBIDDEN')) return { error: t(lang, 'consent.errForbidden') };
    return { error: t(lang, 'consent.errSave') };
  }

  revalidatePath('/portal/consent');
  return { error: null, effective: (data as { effective: boolean }).effective };
}
