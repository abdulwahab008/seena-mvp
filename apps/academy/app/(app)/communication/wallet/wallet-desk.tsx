'use client';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import React, { useState } from 'react';
import { topUpWalletAction, checkCampaignCreditGuardAction } from './actions';
import { formatDateTimePk, formatTimePk } from '@/lib/dates';
import { formatPkr } from '@/lib/format-money';
import { parseRupees } from '@/lib/money';
import { LatestOnly } from '@/components/ui/list-controls';

interface RateCardItem {
  id: string;
  channel: string;
  encoding: string;
  network: string;
  rate_paisa: number;
  effective_from: string;
  effective_to: string | null;
}

interface WalletTxn {
  id: string;
  txn_type: string;
  amount_paisa: number;
  balance_after_paisa: number;
  reference: string;
  created_at: string;
}

interface LedgerItem {
  id: string;
  channel: string;
  units: number;
  cost_paisa: number;
  conversation_id: string | null;
  status: string;
  created_at: string;
}

interface MonthlySpend {
  billing_month: string;
  channel: string;
  total_units: number;
  total_spend_pkr: number;
}

interface WalletDeskProps {
  balancePaisa: number;
  currency: string;
  rateCards: RateCardItem[];
  transactions: WalletTxn[];
  ledger: LedgerItem[];
  /** How many cost ledger rows there are in all; `ledger` holds the latest 25. */
  ledgerTotal?: number;
  monthlySpend: MonthlySpend[];
  role: string;
}

export function WalletDesk({
  balancePaisa: initialBalance,
  currency,
  rateCards,
  transactions,
  ledger,
  ledgerTotal = ledger.length,
  monthlySpend,
  role,
}: WalletDeskProps) {
  const [balancePaisa, setBalancePaisa] = useState(initialBalance);
  const [txnList, setTxnList] = useState(transactions);
  const [topUpAmount, setTopUpAmount] = useState('5000');
  const [topUpRef, setTopUpRef] = useState('JazzCash / Bank Transfer');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [notice, setNotice] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  const [activeTab, setActiveTab] = useState<'rates' | 'transactions' | 'ledger' | 'monthly'>('rates');
  // Mirrors top_up_comm_wallet(): only the owner (or the school's super admin) adds credit.
  const canTopUp = role === 'owner' || role === 'super_admin';

  const balancePkr = formatPkr(balancePaisa, { paisa: 'always', bare: true });

  const handleTopUp = async (e: React.FormEvent) => {
    e.preventDefault();
    // Read as rupees and paisa, digit by digit: "12abc" is refused, not read as 12 (audit FIN-19).
    const topUpPaisa = parseRupees(topUpAmount);
    if (topUpPaisa === null || topUpPaisa <= 0) {
      setNotice({ text: 'Enter the amount in rupees, for example 5000 or 5000.50.', type: 'error' });
      return;
    }
    const amount = topUpPaisa / 100;

    setIsSubmitting(true);
    setNotice(null);
    try {
      const res = await topUpWalletAction(amount, topUpRef);
      if (res.success) {
        const newBalance = Number(res.newBalancePaisa);
        setBalancePaisa(newBalance);
        setTxnList((prev) => [
          {
            id: 'temp-' + Date.now(),
            txn_type: 'top_up',
            amount_paisa: topUpPaisa,
            balance_after_paisa: newBalance,
            reference: topUpRef,
            created_at: new Date().toISOString(),
          },
          ...prev,
        ]);
        setNotice({
          text: `Wallet credited with ${formatPkr(amount * 100)}. New balance: ${formatPkr(newBalance, { paisa: 'always' })}`,
          type: 'success',
        });
      } else {
        setNotice({ text: res.error || 'Failed to top up wallet', type: 'error' });
      }
    } catch (err: any) {
      setNotice({ text: err.message || 'Error processing top-up', type: 'error' });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Message Cost Ledger & Credit Guard
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Prepaid balance controls, effective-dated rate cards, exact PKR unit costing & credit exhaustion guard.
          </p>
        </div>
      </div>

      {notice && (
        <div
          className={`p-3 rounded-md text-sm ${
            notice.type === 'success'
              ? 'bg-success-muted text-success border border-success/30'
              : 'bg-destructive-muted text-destructive border border-destructive/30'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Top Section: Wallet Balance & Quick Top-Up */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Balance Card */}
        <div className="p-6 rounded-xl border bg-gradient-to-br from-card to-muted/40 shadow-sm flex flex-col justify-between">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Prepaid Messaging Balance
            </div>
            <div className="text-4xl font-black text-foreground mt-3 flex items-baseline gap-2">
              <span className="text-2xl font-medium text-muted-foreground">PKR</span>
              <span>{balancePkr}</span>
            </div>
            <div className="text-xs text-muted-foreground mt-2">
              Exact ledger: <span className="font-mono">{balancePaisa.toLocaleString('en-PK')} paisa</span>
            </div>
          </div>
          <div className="mt-6 pt-4 border-t flex items-center justify-between text-xs">
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-full font-medium ${
                balancePaisa > 100000
                  ? 'bg-success-muted text-success'
                  : balancePaisa > 20000
                  ? 'bg-warning-muted text-foreground'
                  : 'bg-destructive-muted text-destructive'
              }`}
            >
              {balancePaisa > 100000 ? 'Healthy Balance' : balancePaisa > 20000 ? 'Low Credit' : 'Critical / Empty'}
            </span>
            <span className="text-muted-foreground">Enforced before dispatch</span>
          </div>
        </div>

        {/* Top-Up Form */}
        <div className="md:col-span-2 p-6 rounded-xl border bg-card shadow-sm">
          <div className="text-sm font-semibold text-foreground">Top-Up Messaging Wallet</div>
          <p className="text-xs text-muted-foreground mt-1">
            Deposit prepaid credit to prevent automated campaigns from hitting the credit guard.
          </p>

          {!canTopUp && (
            <p className="mt-4 text-sm text-muted-foreground" data-testid="wallet-topup-owner-only">
              Only the school owner can add credit to the wallet.
            </p>
          )}
          <form onSubmit={handleTopUp} className={canTopUp ? 'mt-4 space-y-4' : 'hidden'}>
            <div className="flex flex-wrap gap-2">
              {[2000, 5000, 10000, 25000, 50000].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setTopUpAmount(amt.toString())}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium border transition-colors ${
                    topUpAmount === amt.toString()
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-background hover:bg-muted text-foreground'
                  }`}
                >
                  {formatPkr(amt * 100)}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-muted-foreground font-medium">Custom Amount (PKR)</label>
                <input aria-label="Custom Amount (PKR)"
                  type="number"
                  min="1"
                  step="any"
                  value={topUpAmount}
                  onChange={(e) => setTopUpAmount(e.target.value)}
                  className="mt-1 w-full rounded border px-3 py-2 text-sm bg-background"
                  placeholder="5000"
                />
              </div>
              <div>
                <label className="text-xs text-muted-foreground font-medium">Payment Reference / Note</label>
                <input aria-label="Payment Reference / Note"
                  type="text"
                  value={topUpRef}
                  onChange={(e) => setTopUpRef(e.target.value)}
                  className="mt-1 w-full rounded border px-3 py-2 text-sm bg-background"
                  placeholder="e.g. JazzCash Ref #88291"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isSubmitting || !topUpAmount}
                className="rounded-md bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold px-4 py-2 transition-colors disabled:opacity-50"
              >
                {isSubmitting ? 'Crediting...' : 'Add Credit to Wallet'}
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* Tabs Section */}
      <div className="border-b border-border flex items-center gap-4">
        <button
          onClick={() => setActiveTab('rates')}
          className={`pb-2 text-sm font-medium border-b-2 transition-colors ${
            activeTab === 'rates'
              ? 'border-primary text-primary'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          Effective Rate Cards
        </button>
        <button
          onClick={() => setActiveTab('ledger')}
          className={`pb-2 text-sm font-medium border-b-2 transition-colors ${
            activeTab === 'ledger'
              ? 'border-primary text-primary'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          Cost Ledger Entries ({ledgerTotal})
        </button>
        <button
          onClick={() => setActiveTab('transactions')}
          className={`pb-2 text-sm font-medium border-b-2 transition-colors ${
            activeTab === 'transactions'
              ? 'border-primary text-primary'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          Wallet Transaction Audit ({transactions.length})
        </button>
        <button
          onClick={() => setActiveTab('monthly')}
          className={`pb-2 text-sm font-medium border-b-2 transition-colors ${
            activeTab === 'monthly'
              ? 'border-primary text-primary'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          Monthly Spend
        </button>
      </div>

      {/* Tab 1: Rate Cards */}
      {activeTab === 'rates' && (
        <div className="border rounded-lg overflow-hidden bg-card">
          <Table className="text-xs">
            <TableHeader>
              <TableRow>
                <TableHead>Channel</TableHead>
                <TableHead>Encoding / Type</TableHead>
                <TableHead>Network</TableHead>
                <TableHead>Rate (Paisa)</TableHead>
                <TableHead>Rate (PKR)</TableHead>
                <TableHead>Effective From</TableHead>
                <TableHead>Effective To</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rateCards.map((rc) => (
                <TableRow key={rc.id}>
                  <TableCell className="font-semibold uppercase">{rc.channel}</TableCell>
                  <TableCell>
                    <span className="font-mono text-xs">
                      {rc.encoding === 'ucs2' ? 'Urdu (UCS-2)' : rc.encoding === 'gsm7' ? 'English (GSM-7)' : rc.encoding}
                    </span>
                  </TableCell>
                  <TableCell className="font-medium capitalize">{rc.network}</TableCell>
                  <TableCell className="font-mono font-semibold">{rc.rate_paisa} paisa</TableCell>
                  <TableCell className="font-mono text-success font-bold">
                    PKR {(rc.rate_paisa / 100).toFixed(2)} / unit
                  </TableCell>
                  <TableCell className="text-muted-foreground">{rc.effective_from}</TableCell>
                  <TableCell className="text-muted-foreground">{rc.effective_to || 'Active (Current)'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Tab 2: Cost Ledger */}
      {activeTab === 'ledger' && (
        <div className="border rounded-lg overflow-hidden bg-card">
          <Table className="text-xs">
            <TableHeader>
              <TableRow>
                <TableHead>Time</TableHead>
                <TableHead>Channel</TableHead>
                <TableHead>Units</TableHead>
                <TableHead>Cost (Paisa)</TableHead>
                <TableHead>Cost (PKR)</TableHead>
                <TableHead>Conversation ID</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ledger.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center text-muted-foreground">
                    No cost ledger rows recorded yet.
                  </TableCell>
                </TableRow>
              ) : (
                ledger.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {formatTimePk(item.created_at)}
                    </TableCell>
                    <TableCell className="font-semibold uppercase">{item.channel}</TableCell>
                    <TableCell className="font-medium">{item.units}</TableCell>
                    <TableCell className="font-mono">{item.cost_paisa}</TableCell>
                    <TableCell className="font-mono text-success font-bold">
                      PKR {(item.cost_paisa / 100).toFixed(2)}
                    </TableCell>
                    <TableCell className="font-mono text-muted-foreground">
                      {item.conversation_id || '—'}
                    </TableCell>
                    <TableCell>
                      <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-success-muted text-success">
                        {item.status}
                      </span>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          <LatestOnly shown={ledger.length} limit={25} what="ledger rows" className="mt-2" />
        </div>
      )}

      {/* Tab 3: Transactions */}
      {activeTab === 'transactions' && (
        <div className="border rounded-lg overflow-hidden bg-card">
          <Table className="text-xs">
            <TableHeader>
              <TableRow>
                <TableHead>Date & Time</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Amount (PKR)</TableHead>
                <TableHead>Balance After</TableHead>
                <TableHead>Reference</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {txnList.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-muted-foreground">
                    No wallet transactions recorded.
                  </TableCell>
                </TableRow>
              ) : (
                txnList.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell className="text-muted-foreground whitespace-nowrap">
                      {formatDateTimePk(t.created_at)}
                    </TableCell>
                    <TableCell>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                          t.txn_type === 'top_up'
                            ? 'bg-success-muted text-success'
                            : 'bg-destructive-muted text-destructive'
                        }`}
                      >
                        {t.txn_type}
                      </span>
                    </TableCell>
                    <TableCell className="font-mono font-bold">
                      {t.txn_type === 'top_up' ? '+' : '-'} {formatPkr(t.amount_paisa, { paisa: 'always' })}
                    </TableCell>
                    <TableCell className="font-mono text-muted-foreground">
                      {formatPkr(t.balance_after_paisa, { paisa: 'always' })}
                    </TableCell>
                    <TableCell className="text-foreground">{t.reference}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          <LatestOnly shown={transactions.length} limit={25} what="transactions" className="mt-2" />
        </div>
      )}

      {/* Tab 4: Monthly Spend */}
      {activeTab === 'monthly' && (
        <div className="border rounded-lg overflow-hidden bg-card">
          <Table className="text-xs">
            <TableHeader>
              <TableRow>
                <TableHead>Billing Month</TableHead>
                <TableHead>Channel</TableHead>
                <TableHead>Total Units</TableHead>
                <TableHead>Total Spend (PKR)</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {monthlySpend.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4} className="text-center text-muted-foreground">
                    No monthly spend data available.
                  </TableCell>
                </TableRow>
              ) : (
                monthlySpend.map((ms, idx) => (
                  <TableRow key={idx}>
                    <TableCell className="font-medium">{ms.billing_month}</TableCell>
                    <TableCell className="uppercase font-semibold">{ms.channel}</TableCell>
                    <TableCell className="font-mono">{ms.total_units}</TableCell>
                    <TableCell className="font-mono font-bold text-foreground">
                      {formatPkr(ms.total_spend_pkr * 100)}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
