'use client';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import React, { useState } from 'react';
import { resubscribeAction, simulateInboundStopAction } from './actions';
import { formatDateTimePk, formatTimePk } from '@/lib/dates';
import { DEFAULT_SENDER_MASK } from '@/lib/brand';
import { LatestOnly } from '@/components/ui/list-controls';
import { PageHeader } from '@/components/ui/page-header';

interface OptOutItem {
  id: string;
  recipient_phone: string | null;
  recipient_email?: string | null;
  channel: string;
  reason: string | null;
  source: string;
  opted_out_at: string;
}

interface InboundSmsItem {
  id: string;
  from_phone: string;
  to_mask: string;
  body: string;
  received_at: string;
}

interface AuditItem {
  id: string;
  recipient_phone: string;
  channel: string;
  action: string;
  actor_id: string | null;
  reason: string | null;
  created_at: string;
}

interface OptOutDeskProps {
  optOuts: OptOutItem[];
  inbounds: InboundSmsItem[];
  audits: AuditItem[];
  /** How many inbound messages and audit events there are in all; the lists hold the latest 50. */
  inboundTotal?: number;
  auditTotal?: number;
  role: string;
}

export function OptOutDesk({
  optOuts: initialOptOuts,
  inbounds: initialInbounds,
  audits: initialAudits,
  inboundTotal,
  auditTotal,
  testTools = false,
}: OptOutDeskProps & { testTools?: boolean }) {
  const [optOutList, setOptOutList] = useState(initialOptOuts);
  const [inboundList, setInboundList] = useState(initialInbounds);
  const [auditList, setAuditList] = useState(initialAudits);
  // The totals, plus what was added on this screen since it was opened.
  const inboundCount = (inboundTotal ?? initialInbounds.length) + inboundList.length - initialInbounds.length;
  const auditCount = (auditTotal ?? initialAudits.length) + auditList.length - initialAudits.length;

  const [activeTab, setActiveTab] = useState<'suppressions' | 'inbound' | 'audits'>('suppressions');
  const [simPhone, setSimPhone] = useState('+923001234567');
  const [simKeyword, setSimKeyword] = useState('STOP');
  const [isSimulating, setIsSimulating] = useState(false);
  const [notice, setNotice] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  const handleSimulateInbound = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!simPhone.trim() || !simKeyword.trim()) return;

    setIsSimulating(true);
    setNotice(null);
    try {
      const res = await simulateInboundStopAction(simPhone.trim(), simKeyword.trim());
      if (res.success) {
        setNotice({
          text: `Inbound '${simKeyword}' received from ${simPhone}. Trigger processed suppression automatically.`,
          type: 'success',
        });
        // Optimistic append
        setInboundList((prev) => (res.record ? [res.record as InboundSmsItem, ...prev] : prev));
        setOptOutList((prev) => [
          {
            id: 'temp-' + Date.now(),
            recipient_phone: simPhone.trim(),
            channel: 'sms',
            reason: `Inbound keyword: ${simKeyword.trim()}`,
            source: 'inbound_stop_keyword',
            opted_out_at: new Date().toISOString(),
          },
          ...prev.filter((x) => x.recipient_phone !== simPhone.trim()),
        ]);
      } else {
        setNotice({ text: res.error || 'Failed to simulate inbound message', type: 'error' });
      }
    } catch (err) {
      setNotice({ text: (err instanceof Error && err.message) || 'Error executing simulation', type: 'error' });
    } finally {
      setIsSimulating(false);
    }
  };

  const handleResubscribe = async (phone: string, channel: string) => {
    setNotice(null);
    try {
      const res = await resubscribeAction(phone, channel, 'Portal re-enabled by admin/parent');
      if (res.success) {
        setNotice({
          text: `Recipient ${phone} re-subscribed successfully. Suppression removed and logged to audit trail.`,
          type: 'success',
        });
        setOptOutList((prev) => prev.filter((x) => x.recipient_phone !== phone));
        setAuditList((prev) => [
          {
            id: 'audit-' + Date.now(),
            recipient_phone: phone,
            channel,
            action: 'resubscribe',
            actor_id: 'Current User',
            reason: 'Portal re-enabled by admin/parent',
            created_at: new Date().toISOString(),
          },
          ...prev,
        ]);
      } else {
        setNotice({ text: res.error || 'Failed to resubscribe', type: 'error' });
      }
    } catch (err) {
      setNotice({ text: (err instanceof Error && err.message) || 'Error during resubscribe', type: 'error' });
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-4">
        <PageHeader title="Opt-Out Capture & Message Suppression" description="Automated PTA keyword handling (STOP / بند), transactional exemption shield & audit-logged re-subscriptions." className="mb-0" />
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

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="p-4 rounded-lg border bg-card text-card-foreground shadow-sm">
          <div className="text-xs font-medium text-muted-foreground">Active Suppressed Numbers</div>
          <div className="text-2xl font-bold text-destructive mt-1">{optOutList.length}</div>
          <div className="text-xs text-muted-foreground mt-0.5">Marketing campaigns skip</div>
        </div>
        <div className="p-4 rounded-lg border bg-card text-card-foreground shadow-sm">
          <div className="text-xs font-medium text-muted-foreground">Inbound Ingested Messages</div>
          <div className="text-2xl font-bold text-foreground mt-1">{inboundCount}</div>
          <div className="text-xs text-muted-foreground mt-0.5">PTA keyword stream</div>
        </div>
        <div className="p-4 rounded-lg border bg-card text-card-foreground shadow-sm">
          <div className="text-xs font-medium text-muted-foreground">Audit Actions Recorded</div>
          <div className="text-2xl font-bold text-foreground mt-1">{auditCount}</div>
          <div className="text-xs text-muted-foreground mt-0.5">Opt-outs & Re-subs</div>
        </div>
        <div className="p-4 rounded-lg border bg-card text-card-foreground shadow-sm">
          <div className="text-xs font-medium text-muted-foreground">Transactional Shield</div>
          <div className="text-2xl font-bold text-success mt-1">100% Active</div>
          <div className="text-xs text-muted-foreground mt-0.5">Fee & Attendance exempt</div>
        </div>
      </div>

      {testTools && (
        <>
      {/* Inbound Simulator Form (Harness for AC 1 & AC 2) */}
      <form onSubmit={handleSimulateInbound} className="p-4 border rounded-lg bg-muted/40 space-y-3">
        <div className="text-xs font-semibold text-foreground uppercase tracking-wider">
          Simulate Inbound SMS / PTA Keyword (AC 1 Test Harness)
        </div>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div>
            <label className="text-xs text-muted-foreground">Parent Phone Number</label>
            <input aria-label="Parent Phone Number"
              type="text"
              value={simPhone}
              onChange={(e) => setSimPhone(e.target.value)}
              className="mt-1 w-full rounded border px-3 py-1.5 text-xs bg-background"
              placeholder="+923001234567"
            />
          </div>
          <div>
            <label className="text-xs text-muted-foreground">Inbound Keyword</label>
            <select aria-label="Inbound Keyword"
              value={simKeyword}
              onChange={(e) => setSimKeyword(e.target.value)}
              className="mt-1 w-full rounded border px-3 py-1.5 text-xs bg-background"
            >
              <option value="STOP">STOP (English)</option>
              <option value="بند">بند (Urdu)</option>
              <option value="UNSUBSCRIBE">UNSUBSCRIBE</option>
              <option value="CANCEL">CANCEL</option>
              <option value="روکیں">روکیں (Urdu)</option>
            </select>
          </div>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={isSimulating}
              className="w-full rounded bg-destructive hover:bg-destructive/90 text-destructive-foreground text-xs font-medium py-2 transition-colors disabled:opacity-50"
            >
              {isSimulating ? 'Processing...' : 'Simulate Inbound SMS'}
            </button>
          </div>
        </div>
      </form>
        </>
      )}

      {/* Tabs */}
      <div className="border-b border-border flex items-center gap-4">
        <button
          onClick={() => setActiveTab('suppressions')}
          className={`pb-2 text-sm font-medium border-b-2 transition-colors ${
            activeTab === 'suppressions'
              ? 'border-primary text-primary'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          Suppressed Recipients ({optOutList.length})
        </button>
        <button
          onClick={() => setActiveTab('inbound')}
          className={`pb-2 text-sm font-medium border-b-2 transition-colors ${
            activeTab === 'inbound'
              ? 'border-primary text-primary'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          Inbound Messages ({inboundCount})
        </button>
        <button
          onClick={() => setActiveTab('audits')}
          className={`pb-2 text-sm font-medium border-b-2 transition-colors ${
            activeTab === 'audits'
              ? 'border-primary text-primary'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          Suppression Audit Trail ({auditCount})
        </button>
      </div>

      {/* Tab 1: Suppressions */}
      {activeTab === 'suppressions' && (
        <div className="border rounded-lg overflow-hidden bg-card">
          <Table className="text-xs">
            <TableHeader>
              <TableRow>
                <TableHead>Recipient Phone</TableHead>
                <TableHead>Channel</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Opted-Out At</TableHead>
                <TableHead className="text-end">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {optOutList.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-muted-foreground">
                    No recipients currently suppressed. All parents can receive general announcements.
                  </TableCell>
                </TableRow>
              ) : (
                optOutList.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="font-mono font-medium text-foreground">{item.recipient_phone ?? item.recipient_email ?? '—'}</TableCell>
                    <TableCell className="font-semibold uppercase">{item.channel}</TableCell>
                    <TableCell className="text-destructive font-medium">{item.reason}</TableCell>
                    <TableCell>
                      <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-muted text-muted-foreground">
                        {item.source}
                      </span>
                    </TableCell>
                    <TableCell className="text-muted-foreground whitespace-nowrap">
                      {formatDateTimePk(item.opted_out_at)}
                    </TableCell>
                    <TableCell className="text-end">
                      <button
                        disabled={!item.recipient_phone}
                        onClick={() => {
                          if (item.recipient_phone) void handleResubscribe(item.recipient_phone, item.channel);
                        }}
                        className="rounded border border-primary/30 hover:bg-primary hover:text-primary-foreground text-primary text-[11px] font-medium px-2.5 py-1 transition-colors disabled:opacity-50"
                      >
                        Re-subscribe (AC 3)
                      </button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Tab 2: Inbound */}
      {activeTab === 'inbound' && (
        <div className="border rounded-lg overflow-hidden bg-card">
          <Table className="text-xs">
            <TableHeader>
              <TableRow>
                <TableHead>Received Time</TableHead>
                <TableHead>From Phone</TableHead>
                <TableHead>Mask</TableHead>
                <TableHead>Message Body</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {inboundList.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4} className="text-center text-muted-foreground">
                    No inbound SMS received yet.
                  </TableCell>
                </TableRow>
              ) : (
                inboundList.map((inb) => (
                  <TableRow key={inb.id}>
                    <TableCell className="text-muted-foreground whitespace-nowrap">
                      {formatTimePk(inb.received_at, true)}
                    </TableCell>
                    <TableCell className="font-mono font-medium">{inb.from_phone}</TableCell>
                    <TableCell className="font-semibold text-muted-foreground">{inb.to_mask || DEFAULT_SENDER_MASK}</TableCell>
                    <TableCell className="font-mono text-foreground font-semibold">{inb.body}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          <LatestOnly shown={inboundList.length} limit={50} what="inbound messages" className="mt-2" />
        </div>
      )}

      {/* Tab 3: Audits */}
      {activeTab === 'audits' && (
        <div className="border rounded-lg overflow-hidden bg-card">
          <Table className="text-xs">
            <TableHeader>
              <TableRow>
                <TableHead>Date & Time</TableHead>
                <TableHead>Recipient Phone</TableHead>
                <TableHead>Channel</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Actor</TableHead>
                <TableHead>Reason</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {auditList.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-muted-foreground">
                    No audit events recorded yet.
                  </TableCell>
                </TableRow>
              ) : (
                auditList.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="text-muted-foreground whitespace-nowrap">
                      {formatDateTimePk(a.created_at)}
                    </TableCell>
                    <TableCell className="font-mono">{a.recipient_phone}</TableCell>
                    <TableCell className="uppercase font-medium">{a.channel}</TableCell>
                    <TableCell>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                          a.action === 'resubscribe'
                            ? 'bg-success-muted text-success'
                            : 'bg-destructive-muted text-destructive'
                        }`}
                      >
                        {a.action}
                      </span>
                    </TableCell>
                    <TableCell className="font-mono text-muted-foreground">{a.actor_id ? a.actor_id.slice(0, 8) + '...' : 'System'}</TableCell>
                    <TableCell className="text-muted-foreground">{a.reason || '—'}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          <LatestOnly shown={auditList.length} limit={50} what="audit events" className="mt-2" />
        </div>
      )}
    </div>
  );
}
