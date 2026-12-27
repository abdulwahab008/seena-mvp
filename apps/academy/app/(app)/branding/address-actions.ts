'use server';

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { campusAddressSchema, type CampusAddressInput } from '@/lib/validation/school';
import { unexpected } from '@/lib/observability/unexpected';
import { withFieldErrors } from '@/lib/field-errors';

// FR-S09: the campus address printed under the school name on report letterhead.
export async function saveCampusAddress(input: CampusAddressInput): Promise<{ error: string | null }> {
  const p = campusAddressSchema.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(p.error) };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('set_campus_address', { p_campus_id: p.data.campusId, p_address_en: p.data.addressEn ?? '', p_address_ur: p.data.addressUr ?? '' });
  if (error) {
    if (error.message.includes('FORBIDDEN')) return { error: 'Only the owner or a principal can change a campus address.' };
    if (error.message.includes('CAMPUS_NOT_FOUND')) return { error: 'That campus is not available to you.' };
    return { error: unexpected(error.message, 'branding/address-actions') };
  }
  revalidatePath('/branding');
  return { error: null };
}
