'use server';

import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { paymentGatewayConfigSchema, type PaymentGatewayConfigInput } from '@/lib/validation/fees';
import { withFieldErrors } from '@/lib/field-errors';

export async function saveGatewayConfig(input: PaymentGatewayConfigInput): Promise<{ error: string | null }> {
  const parsed = paymentGatewayConfigSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.', ...withFieldErrors(parsed.error) };

  const supabase = await supabaseServer();
  const { error } = await supabase.rpc('upsert_payment_gateway_config', {
    p_gateway: parsed.data.gateway,
    p_merchant_id: parsed.data.merchantId,
    p_secret_ref: parsed.data.secretRef,
    p_is_live: parsed.data.isLive,
    p_is_enabled: parsed.data.isEnabled,
  });
  if (error) {
    if (error.message.includes('FORBIDDEN')) return { error: 'Only the owner can change payment gateways.' };
    if (error.message.includes('SECRET_REF_MUST_START_WITH_PAY_SECRET')) {
      return { error: 'The name of the server variable starts with PAY_SECRET_, for example PAY_SECRET_JAZZCASH.' };
    }
    return { error: 'Could not save the gateway.' };
  }

  revalidatePath('/fees/gateways');
  return { error: null };
}
