import { notFound } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { getCurrentActor } from '@/lib/hr/current-role';
import { PageHeader } from '@/components/ui/page-header';
import { GatewayForm } from './gateway-form';
import { ReceiptKeyCard } from './receipt-key-card';
import { headers } from 'next/headers';
import { ownOrigin } from '@/lib/own-origin';
import { formatDateTimePk } from '@/lib/dates';

export const metadata = { title: 'SMS provider' };

export const dynamic = 'force-dynamic';

export default async function SmsGatewayPage() {
  const actor = await getCurrentActor();
  if (!actor || !['super_admin', 'owner'].includes(actor.role)) notFound();
  const supabase = await supabaseServer();
  const { data } = await supabase.rpc('sms_gateway_settings').maybeSingle();
  const config = (data?.config ?? {}) as Record<string, string>;
  const { data: keyMadeAt } = await supabase.rpc('sms_receipt_key_status');
  // The address the SMS company reports to. Built from an address known to be ours, never from
  // the host name this request claims.
  const origin = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, '') || ownOrigin((await headers()).get('host'));
  const receiptAddress = `${origin ?? ''}/api/webhooks/comm/sms?tenant_id=${actor.tenantId}`;

  return (
    <>
      <PageHeader
        title="SMS provider"
        description="Connect your SMS company so attendance alerts, fee reminders and notices go out. Your SMS company gives you the URL, field names and API key. The key is kept secret and not shown again."
      />
      <GatewayForm
        hasKey={data?.has_key ?? false}
        defaults={{
          url: config.url ?? '',
          method: config.method === 'POST' ? 'POST' : 'GET',
          keyParam: config.keyParam ?? 'api_key',
          senderParam: config.senderParam ?? 'sender',
          toParam: config.toParam ?? 'to',
          textParam: config.textParam ?? 'message',
          successMatch: config.successMatch ?? '',
          numberFormat: config.numberFormat === 'local' ? 'local' : 'intl',
          senderId: data?.sender_id ?? '',
          apiKey: '',
        }}
      />
      <ReceiptKeyCard address={receiptAddress} madeAt={keyMadeAt ? formatDateTimePk(keyMadeAt) : null} />
    </>
  );
}
