'use client';

import { useState, useTransition, type ReactNode } from 'react';
import Link from '@/components/app-link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Textarea } from '@/components/ui/textarea';
import { resolveGuardianClaim } from './actions';
import { formatDateTimePk, formatTimePk } from '@/lib/dates';
import { LatestOnly } from '@/components/ui/list-controls';

export type ClaimRow = {
  id: string;
  status: string;
  reason: string | null;
  note: string | null;
  createdAt: string;
  studentName: string;
  grNumber: string | null;
  guardianName: string;
  hasPhone: boolean;
};
export type AttemptRow = { id: string; gr: string | null; outcome: string; at: string };
export type PausedRow = { gr: string; studentId: string | null; studentName: string | null; tries: number; lastAt: string };

const noteSchema = z.object({ note: z.string().trim().max(500).optional() });
type NoteInput = z.infer<typeof noteSchema>;

function ClaimCard({ claim }: { claim: ClaimRow }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [invitePath, setInvitePath] = useState<string | null>(null);
  const router = useRouter();
  const form = useForm<NoteInput>({ resolver: zodResolver(noteSchema) });

  const resolve = (approve: boolean) =>
    form.handleSubmit((values) => {
      setError(null);
      startTransition(async () => {
        const result = await resolveGuardianClaim({ claimId: claim.id, approve, note: values.note });
        if (result.error !== null) setError(result.error);
        else if (result.inviteUrlPath) setInvitePath(result.inviteUrlPath);
        else router.refresh();
      });
    })();

  return (
    <Card data-testid="claim-card">
      <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0 p-4">
        <div>
          <CardTitle className="text-base">
            {claim.guardianName} for {claim.studentName}
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            GR {claim.grNumber ?? '—'} · {formatDateTimePk(claim.createdAt)}
            {claim.reason ? ` · ${claim.reason === 'NO_PHONE' ? 'no phone on record' : 'could not receive the code'}` : ''}
          </p>
        </div>
        <Badge variant={claim.status === 'manual_review' ? 'warning' : 'outline'}>{claim.status.replace('_', ' ')}</Badge>
      </CardHeader>
      {claim.status === 'manual_review' && (
        <CardContent className="space-y-3 p-4 pt-0">
          {!claim.hasPhone && <p className="text-sm text-warning">This guardian has no phone on record. Add one before approving.</p>}
          <Textarea aria-label="How you verified this parent (optional)" placeholder="How you verified this parent (optional)" {...form.register('note')} />
          <div className="flex gap-2">
            <Button type="button" size="sm" disabled={pending || !claim.hasPhone} onClick={() => resolve(true)} data-testid="claim-approve">
              Approve and create invite
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => resolve(false)} data-testid="claim-reject">
              Reject
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </CardContent>
      )}
      {invitePath && (
        <CardContent className="p-4 pt-0">
          <p className="text-sm">Approved. Send this link to the parent (it works once, for 72 hours). It is not shown again:</p>
          <code className="block select-all break-all rounded bg-muted p-2 text-xs" data-testid="claim-invite-link">
            {`${typeof window === 'undefined' ? '' : window.location.origin}${invitePath}`}
          </code>
          <div className="mt-2 flex gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                navigator.clipboard
                  .writeText(`${window.location.origin}${invitePath}`)
                  .then(() => toast.success('Link copied.'))
                  .catch(() => toast.error('Could not copy. Select the link and copy it yourself.'))
              }
            >
              Copy link
            </Button>
            <Button type="button" size="sm" onClick={() => router.refresh()}>
              Done
            </Button>
          </div>
        </CardContent>
      )}
    </Card>
  );
}

/** Every claim waiting for the office, then one page of the others; `pager` moves between those pages. */
export function ClaimsDesk({
  claims,
  attempts,
  attemptTotal = attempts.length,
  paused = [],
  pager,
}: {
  claims: ClaimRow[];
  /** The latest failed attempts of the last 24 hours (50 at most); `attemptTotal` counts them all. */
  attempts: AttemptRow[];
  attemptTotal?: number;
  paused?: PausedRow[];
  pager?: ReactNode;
}) {
  const queue = claims.filter((c) => c.status === 'manual_review');
  const rest = claims.filter((c) => c.status !== 'manual_review');
  return (
    <div className="space-y-6">
      {paused.length > 0 && (
        <section className="space-y-2 rounded-md border border-warning/30 bg-warning-muted p-4" data-testid="claims-paused">
          <h2 className="text-lg font-medium">Sign-up paused right now ({paused.length})</h2>
          <p className="text-sm text-muted-foreground">
            Someone typed the wrong details for these children ten times in an hour, so the public sign-up page is paused for them. The family is
            not stuck: open the child and send the parent an invitation link, which works straight away.
          </p>
          <ul className="divide-y rounded-md border bg-background text-sm">
            {paused.map((p) => (
              <li key={`${p.gr}-${p.studentId ?? 'none'}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span>
                  GR {p.gr}
                  {p.studentName ? ` · ${p.studentName}` : ' · no child with this number at your campus'}
                </span>
                <span className="flex items-center gap-3 text-muted-foreground">
                  {p.tries} wrong tries · last {formatTimePk(p.lastAt, true)}
                  {p.studentId && (
                    <Link href={`/students/${p.studentId}`} className="font-medium text-foreground underline">
                      Open child
                    </Link>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="space-y-3">
        <h2 className="text-lg font-medium">Awaiting verification ({queue.length})</h2>
        {queue.length === 0 ? (
          <EmptyState title="Nothing waiting" description="Claims that need the office appear here." />
        ) : (
          queue.map((c) => <ClaimCard key={c.id} claim={c} />)
        )}
      </section>
      {rest.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-medium">Recent claims</h2>
          {rest.map((c) => (
            <ClaimCard key={c.id} claim={c} />
          ))}
          {pager}
        </section>
      )}
      <section className="space-y-2">
        <h2 className="text-lg font-medium">Failed and locked attempts, last 24 hours ({attemptTotal})</h2>
        {attempts.length === 0 ? (
          <p className="text-sm text-muted-foreground">No failed claim attempts.</p>
        ) : (
          <ul className="divide-y rounded-md border text-sm" data-testid="claim-attempts">
            {attempts.map((a) => (
              <li key={a.id} className="flex justify-between px-3 py-2">
                <span>GR {a.gr ?? '—'}</span>
                <span className="text-muted-foreground">
                  {a.outcome} · {formatTimePk(a.at, true)}
                </span>
              </li>
            ))}
          </ul>
        )}
        <LatestOnly shown={attempts.length} limit={50} what="attempts" />
      </section>
    </div>
  );
}
