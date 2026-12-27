'use server';

import { ownOrigin } from '@/lib/own-origin';
import { headers } from 'next/headers';
import { z } from 'zod';
import { supabaseServer, supabaseServiceRole } from '@/lib/supabase/server';
import { buildCheckout, GATEWAYS, type Checkout } from '@/lib/payments/gateways';
import { paymentSecret } from '@/lib/payments/secret';
import { unexpected } from '@/lib/observability/unexpected';
import { getLang } from '@/lib/i18n/server';
import { t, type Lang } from '@/lib/i18n/messages';

const inputSchema = z.object({ challanId: z.string().uuid(), gateway: z.enum(GATEWAYS) });
const intentSchema = z.object({
  intent_id: z.string().uuid(),
  gateway: z.enum(GATEWAYS),
  gateway_ref: z.string(),
  amount_paisa: z.number().int().positive(),
  expires_at: z.string(),
});

export type InitiatePaymentResult =
  | { error: string }
  | { error: null; checkout: Checkout; amountPaisa: number; expiresAt: string };

// In the parent's language, like the page.
function mapError(lang: Lang, message: string): string {
  if (message.includes('CHALLAN_ALREADY_SETTLED')) return t(lang, 'fees.errSettled');
  if (message.includes('GATEWAY_NOT_CONFIGURED')) return t(lang, 'fees.errNotConfigured');
  if (message.includes('FORBIDDEN')) return t(lang, 'fees.errForbidden');
  return unexpected(message, 'portal/fees', t(lang, 'fees.errStart'));
}

// Signing happens here, on the server, with the secret read from the server
// environment by name — it never reaches the client bundle or the database.
export async function initiatePayment(input: z.input<typeof inputSchema>): Promise<InitiatePaymentResult> {
  const lang = await getLang();
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { error: t(lang, 'fees.errStart') };

  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc('create_payment_intent', { p_challan_id: parsed.data.challanId, p_gateway: parsed.data.gateway });
  if (error) return { error: mapError(lang, error.message) };
  const intent = intentSchema.safeParse(data);
  if (!intent.success) return { error: unexpected('create_payment_intent answered in a shape the page does not know', 'portal/fees', t(lang, 'fees.errStart')) };

  const admin = supabaseServiceRole();
  const { data: row } = await admin.from('payment_intent').select('tenant_id').eq('id', intent.data.intent_id).single();
  const { data: cfg } = await admin
    .from('payment_gateway_config')
    .select('merchant_id, secret_ref')
    .eq('tenant_id', row?.tenant_id ?? '')
    .eq('gateway', parsed.data.gateway)
    .maybeSingle();
  const secret = paymentSecret(cfg?.secret_ref);
  // A 1LINK voucher is just the challan number — it needs no signing secret.
  if (!cfg || (parsed.data.gateway !== 'onelink' && !secret)) return { error: t(lang, 'fees.errUnavailable') };

  // Where the gateway sends the parent back to. Never a host name that only this request vouches for.
  const origin = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, '') || ownOrigin((await headers()).get('host'));
  if (!origin) return { error: t(lang, 'fees.errUnavailable') };
  const checkout = buildCheckout({
    gateway: parsed.data.gateway,
    baseUrl: process.env[`PAYMENT_CHECKOUT_URL_${parsed.data.gateway.toUpperCase()}`],
    merchantId: cfg.merchant_id,
    secret: secret ?? '',
    intent: intent.data,
    returnUrl: `${origin}/portal/fees`,
  });
  if (!checkout) return { error: t(lang, 'fees.errUnavailable') };

  return { error: null, checkout, amountPaisa: intent.data.amount_paisa, expiresAt: intent.data.expires_at };
}
