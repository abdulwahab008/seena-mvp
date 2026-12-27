import { supabaseServiceRole } from '@/lib/supabase/server';
import { emailConfigured } from '@/lib/email/send';
import { isLiveSite } from '@/lib/digests/transport';

/** Called on the server with the signed-in actor's school. Never fetch provider keys for the UI. */
export async function outboxSettings(tenantId: string) {
  if (process.env.MESSAGE_TRANSPORT === 'dev' && !isLiveSite()) return { sms: true, email: true };
  const { data } = await supabaseServiceRole()
    .rpc('sms_gateway_for_dispatch', { p_tenant_id: tenantId })
    .select('provider_id')
    .maybeSingle();
  return { sms: Boolean(data?.provider_id), email: emailConfigured() };
}
