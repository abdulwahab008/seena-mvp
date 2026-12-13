'use client';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import React, { useState } from 'react';
import { runStaleSweeperAction, submitSimulatedReceiptAction } from './actions';
import { formatDatePk, formatTimePk } from '@/lib/dates';
import { LatestOnly } from '@/components/ui/list-controls';

interface DeliveryStats {
  campaign_id: string | null;
  total_messages: number;
  total_attempts: number;
  delivered_count: number;
  failed_count: number;
  expired_count: number;
  pending_sent_count: number;
  delivery_rate_pct: number;
}

interface ReceiptItem {
  id: string;
  provider: string;
  provider_ref: string;
  status: string;
  raw: any;
  received_at: string;
  message_attempt_id: string | null;
}

interface DeadLetterItem {
  id: string;
  provider: string;
  provider_ref: string;
  payload: any;
  reason: string;
  received_at: string;
  expires_at: string;
}

interface ReceiptsDeskProps {
  stats: DeliveryStats[];
  receipts: ReceiptItem[];
  deadLetters: DeadLetterItem[];
  /** How many receipts and undelivered receipts there are in all; the lists hold the latest 50. */
  receiptTotal?: number;
  deadLetterTotal?: number;
  role: string;
}

export function ReceiptsDesk({
  stats,
  receipts: initialReceipts,
  deadLetters: initialDeadLetters,
  receiptTotal = initialReceipts.length,
  deadLetterTotal = initialDeadLetters.length,
  role,
  testTools = false,
}: ReceiptsDeskProps & { testTools?: boolean }) {
  const [activeTab, setActiveTab] = useState<'stats' | 'receipts' | 'dead_letters'>('stats');
  const [isSweeping, setIsSweeping] = useState(false);
  const [isSimulating, setIsSimulating] = useState(false);
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  // Simulation form
  const [simProvider, setSimProvider] = useState('jazz_sms');
  const [simRef, setSimRef] = useState('');
  const [simStatus, setSimStatus] = useState('delivered');

  // Compute overall aggregates
  const totalAttempts = stats.reduce((acc, s) => acc + (s.total_attempts || 0), 0);
  const totalDelivered = stats.reduce((acc, s) => acc + (s.delivered_count || 0), 0);
  const totalFailed = stats.reduce((acc, s) => acc + (s.failed_count || 0), 0);
  const totalExpired = stats.reduce((acc, s) => acc + (s.expired_count || 0), 0);
  const overallRate = totalAttempts > 0 ? ((totalDelivered / totalAttempts) * 100).toFixed(1) : '0.0';

  const handleSweep = async () => {
    setIsSweeping(true);
    setMessage(null);
    try {
      const res = await runStaleSweeperAction(24);
      if (res.success) {
        setMessage({
          text: `Stale sweeper completed: ${res.expiredCount} unreached attempts marked as 'expired'.`,
          type: 'success',
        });
      } else {
        setMessage({ text: res.error || 'Failed to run sweeper', type: 'error' });
      }
    } catch (err: any) {
      setMessage({ text: err.message || 'Error executing sweeper', type: 'error' });
    } finally {
      setIsSweeping(false);
    }
  };

  const handleSimulateReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!simRef.trim()) return;
    setIsSimulating(true);
    setMessage(null);
    try {
      const res = await submitSimulatedReceiptAction(simProvider, simRef.trim(), simStatus);
      if (res.success) {
        setMessage({
          text: `Receipt processed (${res.result?.action || 'applied'}). Status: ${res.result?.new_status || res.result?.status || 'recorded'}`,
          type: 'success',
        });
        setSimRef('');
      } else {
        setMessage({ text: res.error || 'Failed to process receipt', type: 'error' });
      }
    } catch (err: any) {
      setMessage({ text: err.message || 'Error processing receipt', type: 'error' });
    } finally {
      setIsSimulating(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Banner & Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Delivery Receipt Ingestion & Analytics
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Delivery reports from the SMS and WhatsApp providers, and the messages that could not be delivered.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleSweep}
            disabled={isSweeping}
            className="inline-flex items-center justify-center rounded-md bg-warning hover:bg-warning/90 text-warning-foreground text-xs font-medium px-3 py-2 shadow-sm transition-colors disabled:opacity-50"
          >
            {isSweeping ? 'Checking…' : 'Mark messages stuck for 24 hours as failed'}
          </button>
        </div>
      </div>

      {message && (
        <div
          className={`p-3 rounded-md text-sm ${
            message.type === 'success'
              ? 'bg-success-muted text-success border border-success/30'
              : 'bg-destructive-muted text-destructive border border-destructive/30'
          }`}
        >
          {message.text}
        </div>
      )}

      {/* Aggregate KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="p-4 rounded-lg border bg-card text-card-foreground shadow-sm">
          <div className="text-xs font-medium text-muted-foreground">Overall Delivery Rate</div>
          <div className="text-2xl font-bold text-foreground mt-1">{overallRate}%</div>
          <div className="text-xs text-muted-foreground mt-0.5">{totalDelivered} reached</div>
        </div>
        <div className="p-4 rounded-lg border bg-card text-card-foreground shadow-sm">
          <div className="text-xs font-medium text-muted-foreground">Total Dispatched</div>
          <div className="text-2xl font-bold text-foreground mt-1">{totalAttempts}</div>
          <div className="text-xs text-muted-foreground mt-0.5">Attempt records</div>
        </div>
        <div className="p-4 rounded-lg border bg-card text-card-foreground shadow-sm">
          <div className="text-xs font-medium text-muted-foreground">Delivered</div>
          <div className="text-2xl font-bold text-success mt-1">{totalDelivered}</div>
          <div className="text-xs text-muted-foreground mt-0.5">Parent confirmed</div>
        </div>
        <div className="p-4 rounded-lg border bg-card text-card-foreground shadow-sm">
          <div className="text-xs font-medium text-muted-foreground">Expired (Unreached)</div>
          <div className="text-2xl font-bold text-warning mt-1">{totalExpired}</div>
          <div className="text-xs text-muted-foreground mt-0.5">Swept after 24h</div>
        </div>
        <div className="p-4 rounded-lg border bg-card text-card-foreground shadow-sm">
          <div className="text-xs font-medium text-muted-foreground">Dead-Letter Count</div>
          <div className="text-2xl font-bold text-destructive mt-1">{deadLetterTotal}</div>
          <div className="text-xs text-muted-foreground mt-0.5">Unmatched refs</div>
        </div>
      </div>

      {/* Tab Navigation */}
      <div className="border-b border-border flex items-center gap-4">
        <button
          onClick={() => setActiveTab('stats')}
          className={`pb-2 text-sm font-medium border-b-2 transition-colors ${
            activeTab === 'stats'
              ? 'border-primary text-primary'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          Campaign Delivery Breakdown
        </button>
        <button
          onClick={() => setActiveTab('receipts')}
          className={`pb-2 text-sm font-medium border-b-2 transition-colors ${
            activeTab === 'receipts'
              ? 'border-primary text-primary'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          Recent Receipts Log ({receiptTotal})
        </button>
        <button
          onClick={() => setActiveTab('dead_letters')}
          className={`pb-2 text-sm font-medium border-b-2 transition-colors ${
            activeTab === 'dead_letters'
              ? 'border-primary text-primary'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          Not delivered ({deadLetterTotal})
        </button>
      </div>

      {testTools && (
        <>
      {/* Quick Test Ingestion Bar */}
      <form onSubmit={handleSimulateReceipt} className="p-4 border rounded-lg bg-muted/40 space-y-3">
        <div className="text-xs font-semibold text-foreground uppercase tracking-wider">
          Receipt Ingestion Test Tool (AC 1, AC 2 & AC 3 Test Harness)
        </div>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div>
            <label className="text-xs text-muted-foreground">Provider</label>
            <select aria-label="Provider"
              value={simProvider}
              onChange={(e) => setSimProvider(e.target.value)}
              className="mt-1 w-full rounded border px-2 py-1.5 text-xs bg-background"
            >
              <option value="jazz_sms">Jazz SMS</option>
              <option value="telenor_sms">Telenor SMS</option>
              <option value="zong_sms">Zong SMS</option>
              <option value="whatsapp_cloud_api">WhatsApp Cloud API</option>
            </select>
          </div>
          <div>
            <label className="text-xs text-muted-foreground">Provider Reference</label>
            <input aria-label="Provider Reference"
              type="text"
              placeholder="e.g. PROV-REF-1234"
              value={simRef}
              onChange={(e) => setSimRef(e.target.value)}
              className="mt-1 w-full rounded border px-2 py-1.5 text-xs bg-background"
            />
          </div>
          <div>
            <label className="text-xs text-muted-foreground">Incoming Status</label>
            <select aria-label="Incoming Status"
              value={simStatus}
              onChange={(e) => setSimStatus(e.target.value)}
              className="mt-1 w-full rounded border px-2 py-1.5 text-xs bg-background"
            >
              <option value="delivered">delivered</option>
              <option value="sent">sent</option>
              <option value="submitted">submitted</option>
              <option value="failed">failed</option>
              <option value="expired">expired</option>
            </select>
          </div>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={isSimulating || !simRef.trim()}
              className="w-full rounded bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-medium py-2 transition-colors disabled:opacity-50"
            >
              {isSimulating ? 'Applying...' : 'Apply Receipt'}
            </button>
          </div>
        </div>
      </form>
        </>
      )}

      {/* Tab 1: Stats Table */}
      {activeTab === 'stats' && (
        <div className="border rounded-lg overflow-hidden bg-card">
          <Table className="text-xs">
            <TableHeader>
              <TableRow>
                <TableHead>Campaign / Batch</TableHead>
                <TableHead>Total Messages</TableHead>
                <TableHead>Total Attempts</TableHead>
                <TableHead className="text-success">Delivered</TableHead>
                <TableHead className="text-warning">Expired</TableHead>
                <TableHead className="text-destructive">Failed</TableHead>
                <TableHead>Pending Sent</TableHead>
                <TableHead>Delivery Rate</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {stats.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center text-muted-foreground">
                    No campaign delivery data available yet.
                  </TableCell>
                </TableRow>
              ) : (
                stats.map((s, idx) => (
                  <TableRow key={idx}>
                    <TableCell className="font-mono text-foreground">
                      {s.campaign_id ? s.campaign_id.slice(0, 8) + '...' : 'Direct Dispatch'}
                    </TableCell>
                    <TableCell className="font-medium">{s.total_messages}</TableCell>
                    <TableCell>{s.total_attempts}</TableCell>
                    <TableCell className="text-success font-semibold">{s.delivered_count}</TableCell>
                    <TableCell className="text-warning font-semibold">{s.expired_count}</TableCell>
                    <TableCell className="text-destructive font-semibold">{s.failed_count}</TableCell>
                    <TableCell>{s.pending_sent_count}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <div className="w-16 bg-muted rounded-full h-2 overflow-hidden">
                          <div
                            className="bg-success h-2 rounded-full"
                            style={{ width: `${Math.min(s.delivery_rate_pct, 100)}%` }}
                          />
                        </div>
                        <span className="font-semibold">{s.delivery_rate_pct}%</span>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Tab 2: Receipts Audit Stream */}
      {activeTab === 'receipts' && (
        <div className="border rounded-lg overflow-hidden bg-card">
          <Table className="text-xs">
            <TableHeader>
              <TableRow>
                <TableHead>Received At</TableHead>
                <TableHead>Provider</TableHead>
                <TableHead>Provider Ref</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Attempt ID</TableHead>
                <TableHead>Raw Payload</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {initialReceipts.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-muted-foreground">
                    No delivery receipts ingested yet.
                  </TableCell>
                </TableRow>
              ) : (
                initialReceipts.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {formatTimePk(r.received_at, true)}
                    </TableCell>
                    <TableCell className="font-medium">{r.provider}</TableCell>
                    <TableCell className="font-mono">{r.provider_ref}</TableCell>
                    <TableCell>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                          r.status === 'delivered'
                            ? 'bg-success-muted text-success'
                            : r.status === 'failed'
                            ? 'bg-destructive-muted text-destructive'
                            : r.status === 'expired'
                            ? 'bg-warning-muted text-foreground'
                            : 'bg-info-muted text-info'
                        }`}
                      >
                        {r.status}
                      </span>
                    </TableCell>
                    <TableCell className="font-mono text-muted-foreground">
                      {r.message_attempt_id ? r.message_attempt_id.slice(0, 8) + '...' : '—'}
                    </TableCell>
                    <TableCell className="font-mono text-[10px] text-muted-foreground truncate max-w-xs">
                      {JSON.stringify(r.raw)}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          <LatestOnly shown={initialReceipts.length} limit={50} what="receipts" className="mt-2" />
        </div>
      )}

      {/* Tab 3: Dead-Letter Queue (30-day retention) */}
      {activeTab === 'dead_letters' && (
        <div className="border rounded-lg overflow-hidden bg-card">
          <div className="p-3 bg-muted/30 border-b flex items-center justify-between text-xs">
            <span className="text-muted-foreground">
              Payloads with unmatched provider references are retained for 30 days before auto-purge.
            </span>
            <span className="font-semibold text-destructive">
              {deadLetterTotal} Unmatched Receipts
            </span>
          </div>
          <Table className="text-xs">
            <TableHeader>
              <TableRow>
                <TableHead>Received At</TableHead>
                <TableHead>Provider</TableHead>
                <TableHead>Provider Ref</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead>Retained Until</TableHead>
                <TableHead>Payload</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {initialDeadLetters.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-muted-foreground">
                    Dead-letter queue is clear. No unmatched delivery receipts.
                  </TableCell>
                </TableRow>
              ) : (
                initialDeadLetters.map((dl) => (
                  <TableRow key={dl.id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {formatTimePk(dl.received_at, true)}
                    </TableCell>
                    <TableCell className="font-medium">{dl.provider}</TableCell>
                    <TableCell className="font-mono text-destructive">{dl.provider_ref}</TableCell>
                    <TableCell className="font-mono text-[11px] text-warning">{dl.reason}</TableCell>
                    <TableCell className="text-muted-foreground whitespace-nowrap">
                      {formatDatePk(dl.expires_at)} (30d)
                    </TableCell>
                    <TableCell className="font-mono text-[10px] text-muted-foreground truncate max-w-xs">
                      {JSON.stringify(dl.payload)}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          <LatestOnly shown={initialDeadLetters.length} limit={50} what="undelivered receipts" className="mt-2" />
        </div>
      )}
    </div>
  );
}
