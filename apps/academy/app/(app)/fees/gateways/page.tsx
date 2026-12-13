import { supabaseServer } from '@/lib/supabase/server';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { GatewayForm } from './gateway-form';
import { formatDateTimePk } from '@/lib/dates';
import { formatPkr } from '@/lib/format-money';
import { isPaymentSecretName, paymentSecret } from '@/lib/payments/secret';
import { LatestOnly } from '@/components/ui/list-controls';

export const metadata = { title: 'Online payments' };

// What the accountant reads for each kind of alert.
const ALERT_LABEL: Record<string, string> = {
  amount_mismatch: 'Less than expected',
  overpayment: 'More than expected',
  late_success: 'Paid late or not fully allocated',
  invalid_amount: 'Reported as paid, with no amount',
};

// Why a saved gateway cannot work on this server, or null when it can.
function keyProblem(gateway: string, secretRef: string): string | null {
  if (!isPaymentSecretName(secretRef)) return 'Not working: the variable name must start with PAY_SECRET_. Save it again under such a name.';
  // A 1LINK voucher is the challan number; only its payment notice needs the key.
  if (!paymentSecret(secretRef)) return gateway === 'onelink' ? 'Payment notices are refused: this variable is not set on the server.' : 'Not working: this variable is not set on the server.';
  return null;
}

export default async function PaymentGatewaysPage() {
  const supabase = await supabaseServer();
  const [cfgRes, alertRes] = await Promise.all([
    supabase.from('payment_gateway_config').select('id, gateway, merchant_id, is_live, is_enabled, secret_ref').order('gateway'),
    supabase
      .from('payment_alert')
      // The latest 50, with the true number of open alerts for the heading (it stopped at 50).
      .select('id, kind, expected_paisa, received_paisa, detail, created_at, resolved_at', { count: 'exact' })
      .is('resolved_at', null)
      .order('created_at', { ascending: false })
      .order('id')
      .limit(50),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Online payments</h1>
        <p className="text-sm text-muted-foreground">
          Gateways parents can pay with, and payment callbacks that need a human look.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Configured gateways</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {(cfgRes.data ?? []).length === 0 && <p className="text-muted-foreground">None yet. Parents will see the printable challan only.</p>}
          {(cfgRes.data ?? []).map((g) => {
            const problem = keyProblem(g.gateway, g.secret_ref);
            return (
              <div key={g.id} className="border-b py-1" data-testid="gateway-row">
                <div className="flex justify-between">
                  <span>
                    {g.gateway} · merchant {g.merchant_id} · {g.is_live ? 'live' : 'sandbox'}
                  </span>
                  <span className="text-muted-foreground">
                    {g.is_enabled ? 'enabled' : 'disabled'} · key in {g.secret_ref}
                  </span>
                </div>
                {problem && (
                  <p className="text-destructive" data-testid="gateway-key-problem">
                    {problem}
                  </p>
                )}
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Add or update a gateway</CardTitle>
        </CardHeader>
        <CardContent>
          <GatewayForm />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Payment alerts ({(alertRes.count ?? 0).toLocaleString('en-PK')})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {(alertRes.data ?? []).length === 0 && <p className="text-muted-foreground">No open alerts.</p>}
          {(alertRes.data ?? []).map((a) => (
            <div key={a.id} className="border-b py-1" data-testid="payment-alert">
              <div className="flex justify-between">
                <span>
                  {ALERT_LABEL[a.kind] ?? a.kind.replaceAll('_', ' ')} — expected {formatPkr(a.expected_paisa ?? 0)}, received{' '}
                  {a.received_paisa == null ? 'no amount' : formatPkr(a.received_paisa)}
                </span>
                <span className="text-muted-foreground">{formatDateTimePk(a.created_at)}</span>
              </div>
              {a.detail && <p className="text-muted-foreground">{a.detail}</p>}
            </div>
          ))}
          <LatestOnly shown={(alertRes.data ?? []).length} limit={50} what="open alerts" />
        </CardContent>
      </Card>
    </div>
  );
}
