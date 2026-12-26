'use client';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import * as React from 'react';
import { useRouter } from 'next/navigation';
import {
  Send,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Radio,
  FileText,
  Search,
  Plus,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import {
  OutboxMessageRow,
  OutboxStats,
  createOutboundMessage,
  sendQueuedMessagesNow,
  resolveUnknownOutboxAttempt,
} from '../actions';
import { formatDatePk, formatTimePk } from '@/lib/dates';
import { outboxNote } from '@/lib/comm/outbox-note';
import { toast } from 'sonner';
import { DEFAULT_SENDER_MASK } from '@/lib/brand';
import { PageHeader } from '@/components/ui/page-header';

type Campus = { id: string; code: string; name: string };

export function OutboxDesk({
  channels,
  initialMessages,
  initialStats,
  campuses,
  selectedCampusId,
}: {
  channels: { sms: boolean; email: boolean };
  initialMessages: OutboxMessageRow[];
  initialStats: OutboxStats;
  campuses: Campus[];
  selectedCampusId: string | null;
}) {
  const router = useRouter();
  const [messages, setMessages] = React.useState<OutboxMessageRow[]>(initialMessages);
  const [stats, setStats] = React.useState<OutboxStats>(initialStats);
  const [activeTab, setActiveTab] = React.useState<string>('all');
  const [search, setSearch] = React.useState<string>('');
  const [selectedMessage, setSelectedMessage] = React.useState<OutboxMessageRow | null>(null);

  // Compose Modal State
  const [isComposeOpen, setIsComposeOpen] = React.useState<boolean>(false);
  const [composeCampus, setComposeCampus] = React.useState<string>(selectedCampusId || campuses[0]?.id || '');
  const [composeChannel, setComposeChannel] = React.useState<'sms' | 'email'>(channels.sms ? 'sms' : 'email');
  const [recipient, setRecipient] = React.useState('');
  const isEmail = composeChannel === 'email';
  const [composeBody, setComposeBody] = React.useState<string>('');
  const [isSubmitting, setIsSubmitting] = React.useState<boolean>(false);

  // Resolve Modal State
  const [resolveAttemptId, setResolveAttemptId] = React.useState<string | null>(null);
  const [resolveStatus, setResolveStatus] = React.useState<'delivered' | 'sent' | 'failed'>('delivered');
  const [resolveRef, setResolveRef] = React.useState<string>('');
  const [isResolving, setIsResolving] = React.useState<boolean>(false);

  // Batch Processing
  const [isDispatching, setIsDispatching] = React.useState<boolean>(false);
  const [dispatchNote, setDispatchNote] = React.useState<string | null>(null);

  React.useEffect(() => {
    setMessages(initialMessages);
  }, [initialMessages]);

  React.useEffect(() => {
    setStats(initialStats);
  }, [initialStats]);

  const filteredMessages = messages.filter((m) => {
    if (activeTab !== 'all' && m.status !== activeTab) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      const matchContact = (m.recipient_phone || m.recipient_email)?.toLowerCase().includes(q);
      const matchBody = m.body?.toLowerCase().includes(q);
      const matchIdem = m.idempotency_key?.toLowerCase().includes(q);
      if (!matchContact && !matchBody && !matchIdem) return false;
    }
    return true;
  });

  const handleCampusChange = (campusId: string) => {
    const url = new URL(window.location.href);
    if (campusId) {
      url.searchParams.set('campus', campusId);
    } else {
      url.searchParams.delete('campus');
    }
    router.push(url.toString());
  };

  const handleCompose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!composeBody.trim()) return;
    setIsSubmitting(true);
    const res = await createOutboundMessage({
      campusId: composeCampus,
      channel: composeChannel,
      recipientPhone: isEmail ? undefined : recipient.trim(),
      recipientEmail: isEmail ? recipient.trim() : undefined,
      body: composeBody,
    });
    setIsSubmitting(false);
    if (res.success) {
      setIsComposeOpen(false);
      if (res.messageId) {
        setMessages((prev) => [
          {
            id: res.messageId!,
            tenant_id: '',
            campus_id: composeCampus,
            batch_id: null,
            recipient_type: 'guardian',
            recipient_id: null,
            recipient_phone: isEmail ? null : recipient.trim(),
            recipient_email: isEmail ? recipient.trim() : null,
            channel: composeChannel,
            sender_id: DEFAULT_SENDER_MASK,
            subject: null,
            body: composeBody,
            status: 'queued',
            scheduled_at: new Date().toISOString(),
            claimed_at: null,
            claimed_by: null,
            idempotency_key: null,
            metadata: {},
            created_at: new Date().toISOString(),
            attempts: [],
          },
          ...prev,
        ]);
        setStats((prev) => ({ ...prev, queued: prev.queued + 1, total: prev.total + 1 }));
      }
      setComposeBody('');
      setRecipient('');
      router.refresh();
    } else {
      toast.error(`The message was not created: ${res.error}`);
    }
  };

  const handleDispatchBatch = async () => {
    setIsDispatching(true);
    setDispatchNote(null);
    const res = await sendQueuedMessagesNow();
    setIsDispatching(false);
    if (res.success && res.summary) {
      const s = res.summary;
      const parts = [`${s.sent} sent`];
      if (s.retrying) parts.push(`${s.retrying} will be retried`);
      if (s.fellBack) parts.push(`${s.fellBack} moved to a backup channel`);
      if (s.failed) parts.push(`${s.failed} failed`);
      if (s.noProvider) parts.push(`${s.noProvider} had no gateway set up for the first channel`);
      setDispatchNote(
        s.claimed === 0 ? 'Nothing was waiting to be sent.' : `${parts.join(', ')}.${s.drained ? '' : ' More are waiting and go out within a minute.'}`,
      );
      router.refresh();
    } else {
      setDispatchNote(`Could not send: ${res.error}`);
    }
  };

  const handleResolveUnknown = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolveAttemptId || !resolveRef) return;
    setIsResolving(true);
    const res = await resolveUnknownOutboxAttempt(resolveAttemptId, resolveStatus, resolveRef);
    setIsResolving(false);
    if (res.success) {
      setResolveAttemptId(null);
      setSelectedMessage(null);
      router.refresh();
    } else {
      toast.error(`The attempt was not resolved: ${res.error}`);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b pb-4">
        <PageHeader title="Message Outbox" description="Write a message and check if it was delivered." className="mb-0" />
        <div className="flex flex-wrap items-center gap-3">
          <select aria-label="Campus"
            value={selectedCampusId || ''}
            onChange={(e) => handleCampusChange(e.target.value)}
            className="rounded-md border border-input bg-background px-3 py-1.5 text-sm ring-offset-background"
          >
            <option value="">All Campuses</option>
            {campuses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.code})
              </option>
            ))}
          </select>

          <Button
            variant="outline"
            size="sm"
            onClick={handleDispatchBatch}
            disabled={isDispatching}
            className="gap-1.5"
          >
            <RefreshCw className={`h-4 w-4 ${isDispatching ? 'animate-spin' : ''}`} />
            {isDispatching ? 'Sending…' : 'Send queued messages now'}
          </Button>

          <Button
            size="sm"
            onClick={() => setIsComposeOpen(true)}
            disabled={!channels.sms && !channels.email}
            className="gap-1.5"
          >
            <Plus className="h-4 w-4" />
            New Message
          </Button>
        </div>
      </div>

      {(!channels.sms || !channels.email) && (
        <p className="text-sm text-muted-foreground" data-testid="channel-setup">
          {!channels.sms && 'Ask your school owner to connect an SMS provider. '}
          {!channels.email && 'Email delivery needs to be set up by your administrator.'}
        </p>
      )}

      {dispatchNote && (
        <p role="status" data-testid="outbox-dispatch-note" className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-foreground">
          {dispatchNote}
        </p>
      )}

      {/* Metrics Row */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-lg border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium uppercase">Queued</span>
            <Clock className="h-4 w-4 text-info" />
          </div>
          <p className="mt-2 text-2xl font-bold text-foreground">{stats.queued}</p>
        </div>

        <div className="rounded-lg border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium uppercase">Claimed</span>
            <Radio className="h-4 w-4 text-warning" />
          </div>
          <p className="mt-2 text-2xl font-bold text-foreground">{stats.claimed}</p>
        </div>

        <div className="rounded-lg border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium uppercase">Sending</span>
            <Send className="h-4 w-4 text-primary" />
          </div>
          <p className="mt-2 text-2xl font-bold text-foreground">{stats.sending}</p>
        </div>

        <div className="rounded-lg border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium uppercase">Delivered</span>
            <CheckCircle2 className="h-4 w-4 text-success" />
          </div>
          <p className="mt-2 text-2xl font-bold text-foreground">{stats.delivered}</p>
        </div>

        <div className="rounded-lg border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium uppercase">Unknown (Timeout)</span>
            <AlertTriangle className="h-4 w-4 text-warning" />
          </div>
          <p className="mt-2 text-2xl font-bold text-foreground">{stats.unknown}</p>
        </div>

        <div className="rounded-lg border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium uppercase">Failed</span>
            <AlertTriangle className="h-4 w-4 text-destructive" />
          </div>
          <p className="mt-2 text-2xl font-bold text-foreground">{stats.failed}</p>
        </div>
      </div>

      {/* Tabs & Search */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-1 rounded-lg border bg-muted/40 p-1">
          {['all', 'queued', 'claimed', 'sending', 'delivered', 'unknown', 'failed'].map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`rounded-md px-3 py-1 text-xs font-medium capitalize transition-colors ${
                activeTab === tab
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <input aria-label="Search phone, email or message"
            type="text"
            placeholder="Search phone, email or message..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-md border border-input bg-background ps-8 pe-3 py-1.5 text-sm ring-offset-background"
          />
        </div>
      </div>

      {/* Table */}
      <div className="rounded-md border bg-card shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Scheduled / Created</TableHead>
                <TableHead>Channel</TableHead>
                <TableHead>Recipient</TableHead>
                <TableHead>Message Body</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Attempts</TableHead>
                <TableHead className="text-end">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredMessages.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                    No messages found matching current filter.
                  </TableCell>
                </TableRow>
              ) : (
                filteredMessages.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                      {formatTimePk(m.created_at, true)}
                      <div className="text-xs text-muted-foreground">
                        {formatDatePk(m.created_at)}
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <span className="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold uppercase bg-muted text-foreground">
                        {m.channel}
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap font-medium text-foreground">
                      {m.recipient_phone || m.recipient_email || '—'}
                      <div className="text-xs text-muted-foreground capitalize">
                        {m.recipient_type}
                      </div>
                    </TableCell>
                    <TableCell className="max-w-xs truncate text-muted-foreground" title={m.body}>
                      {m.body}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${
                          m.status === 'delivered'
                            ? 'bg-success-muted text-success'
                            : m.status === 'queued'
                            ? 'bg-info-muted text-info'
                            : m.status === 'claimed'
                            ? 'bg-warning-muted text-foreground'
                            : m.status === 'unknown'
                            ? 'bg-warning-muted text-foreground'
                            : m.status === 'failed'
                            ? 'bg-destructive-muted text-destructive'
                            : 'bg-muted text-foreground'
                        }`}
                      >
                        {m.status}
                      </span>
                      {outboxNote(m) && (
                        <div className="mt-1 text-[11px] text-muted-foreground" data-testid="outbox-note">
                          {outboxNote(m)}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                      {m.attempts?.length || 0} attempt(s)
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-end">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setSelectedMessage(m)}
                        className="h-8 px-2 text-xs"
                      >
                        Inspect
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      {/* Inspect Message Drawer / Modal */}
      {selectedMessage && (
        <Modal
          open={!!selectedMessage}
          onClose={() => setSelectedMessage(null)}
          title="Message Outbox Details"
          size="lg"
        >
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-4 rounded-md bg-muted/40 p-3">
              <div>
                <span className="text-xs text-muted-foreground">Message ID</span>
                <p className="font-mono text-xs text-foreground">{selectedMessage.id}</p>
              </div>
              <div>
                <span className="text-xs text-muted-foreground">Duplicate guard key</span>
                <p className="font-mono text-xs text-foreground">{selectedMessage.idempotency_key || 'None'}</p>
              </div>
              <div>
                <span className="text-xs text-muted-foreground">Recipient</span>
                <p className="font-medium text-foreground">{selectedMessage.recipient_phone || selectedMessage.recipient_email}</p>
              </div>
              <div>
                <span className="text-xs text-muted-foreground">Channel / Status</span>
                <p className="font-medium capitalize text-foreground">{selectedMessage.channel} • {selectedMessage.status}</p>
              </div>
            </div>

            <div>
              <span className="text-xs font-medium text-muted-foreground">Message Body</span>
              <div className="mt-1 rounded-md border p-3 font-mono text-xs text-foreground bg-background whitespace-pre-wrap">
                {selectedMessage.body}
              </div>
            </div>

            <div>
              <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                Dispatch Attempts ({selectedMessage.attempts?.length || 0})
              </span>
              <div className="mt-2 space-y-2">
                {(!selectedMessage.attempts || selectedMessage.attempts.length === 0) ? (
                  <p className="text-xs text-muted-foreground italic">No dispatch attempts recorded yet.</p>
                ) : (
                  selectedMessage.attempts.map((att) => (
                    <div key={att.id} className="rounded border p-3 bg-card">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-xs">
                          Attempt #{att.attempt_number} • Status: <span className="uppercase">{att.status}</span>
                        </span>
                        <span className="text-[11px] text-muted-foreground">
                          {formatTimePk(att.dispatched_at, true)}
                        </span>
                      </div>
                      {att.provider_ref && (
                        <div className="mt-1 text-xs">
                          <span className="text-muted-foreground">Provider Ref: </span>
                          <span className="font-mono">{att.provider_ref}</span>
                        </div>
                      )}
                      {att.error_code && (
                        <div className="mt-1 text-xs text-destructive">
                          {att.error_code}: {att.error_message}
                        </div>
                      )}
                      {att.status === 'timeout' || att.status === 'unknown' ? (
                        <div className="mt-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setResolveAttemptId(att.id);
                              setResolveRef(att.provider_ref || 'JAZZ-DLR-AUTO-01');
                            }}
                            className="h-7 text-xs text-warning border-warning/30"
                          >
                            Resolve Status via Aggregator Lookup
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </Modal>
      )}

      {/* Compose Modal */}
      <Modal
        open={isComposeOpen}
        onClose={() => setIsComposeOpen(false)}
        title="New message"
        size="md"
      >
        <form onSubmit={handleCompose} className="space-y-4 text-sm">
          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1">Campus</label>
            <select aria-label="Campus"
              value={composeCampus}
              onChange={(e) => setComposeCampus(e.target.value)}
              className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm"
              required
            >
              {campuses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.code})
                </option>
              ))}
            </select>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">Channel</label>
              <select aria-label="Channel"
                value={composeChannel}
                onChange={(e) => {
                  setComposeChannel(e.target.value as typeof composeChannel);
                  setRecipient('');
                }}
                className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm"
              >
                {channels.sms && <option value="sms">SMS</option>}
                {channels.email && <option value="email">Email</option>}
              </select>
            </div>
            <div>
              <label htmlFor="outbox-recipient" className="block text-xs font-medium text-muted-foreground mb-1">
                {isEmail ? 'Recipient email' : 'Recipient phone'}
              </label>
              <input id="outbox-recipient"
                type={isEmail ? 'email' : 'tel'}
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
                placeholder={isEmail ? 'parent@example.com' : '+923001234567'}
                className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm"
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-muted-foreground mb-1">Body</label>
            <textarea aria-label="Body"
              rows={4}
              value={composeBody}
              onChange={(e) => setComposeBody(e.target.value)}
              placeholder="Enter message body or notification text..."
              className="w-full rounded-md border border-input bg-background p-3 text-sm"
              required
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsComposeOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={isSubmitting || !channels[composeChannel] || !composeBody.trim() || !recipient.trim()}>
              {isSubmitting ? 'Queuing…' : 'Queue Message'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Resolve Timeout Modal */}
      {resolveAttemptId && (
        <Modal
          open={!!resolveAttemptId}
          onClose={() => setResolveAttemptId(null)}
          title="Resolve Unknown Aggregator Attempt"
          size="sm"
        >
          <form onSubmit={handleResolveUnknown} className="space-y-4 text-sm">
            <p className="text-xs text-muted-foreground">
              Pakistani SMS aggregators occasionally return HTTP 504 Gateway Timeout while still delivering the message.
              Use this to record provider reference verification without causing duplicate SMS sends.
            </p>

            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">Provider Message Ref</label>
              <input aria-label="Provider Message Ref"
                type="text"
                value={resolveRef}
                onChange={(e) => setResolveRef(e.target.value)}
                placeholder="e.g. JAZZ-DLR-998811"
                className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm font-mono"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">Verified Status</label>
              <select aria-label="Verified Status"
                value={resolveStatus}
                onChange={(e) => setResolveStatus(e.target.value as typeof resolveStatus)}
                className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm"
              >
                <option value="delivered">Delivered</option>
                <option value="sent">Sent (Pending DLR)</option>
                <option value="failed">Failed / Undelivered</option>
              </select>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setResolveAttemptId(null)}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={isResolving}>
                {isResolving ? 'Resolving...' : 'Confirm Resolution'}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
