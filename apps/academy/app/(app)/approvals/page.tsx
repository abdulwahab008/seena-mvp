import Link from '@/components/app-link';
import { CheckCircle2, ChevronRight, Inbox } from 'lucide-react';
import { supabaseServer } from '@/lib/supabase/server';
import { allRows } from '@/lib/supabase/all-rows';
import { loadFrame } from '@/lib/frame';
import { buildInbox, inboxTotal, waitingSince, type InboxEntry } from '@/lib/approvals';
import { resolveFeatureSet, visibleNavSections } from '@/lib/features';
import { NAV_SECTIONS, navSectionsForRole } from '@/lib/navigation';
import { PageHeader } from '@/components/ui/page-header';
import { EmptyState } from '@/components/ui/empty-state';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

export const metadata = { title: 'Approvals inbox' };

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

type PendingConcession = { id: string; studentId: string; studentName: string; grNumber: string | null; scheme: string };

/**
 * Audit UX-04: everything waiting for this person's decision, in one place. A principal used to open
 * some twenty screens to find out whether anything was waiting; this page counts them and leads to each.
 *
 * It shows what `approvals_inbox()` returns and nothing more: that function repeats the rules of the
 * functions that take each decision, so a count here is something this person can act on. The
 * decision itself is still taken on the queue's own screen, where its details are.
 */
export default async function ApprovalsInboxPage() {
  const supabase = await supabaseServer();
  // The counts, the person's role and the school's modules all come with the page frame
  // (lib/frame.ts), which has already asked for them: nothing is read a second time here.
  const answer = await loadFrame();
  const frame = answer.kind === 'staff' ? answer.frame : null;
  // In the header a failed inbox only costs the badge. Here the inbox is the page: say it could not
  // be loaded rather than show "nothing is waiting".
  if (frame && frame.inbox === null) throw new Error('The approvals inbox could not be read.');
  const role = frame?.appUser.app_role ?? 'none';
  const inbox = buildInbox(frame?.inbox);
  const total = inboxTotal(inbox);
  const waiting = inbox.filter((e) => e.waiting > 0);

  // An empty queue is only worth listing when its screen is in this person's menu: a school that has
  // switched transport off should not be told that no transport requests are waiting.
  const forRole = navSectionsForRole(NAV_SECTIONS, role);
  const { features } = resolveFeatureSet(frame?.appUser.tenant_id ?? '', frame?.features, frame?.featuresError ? { message: frame.featuresError } : null);
  const inMenu = new Set(visibleNavSections(forRole, features).flatMap((s) => s.items.flatMap((i) => [i.href, ...(i.tabs?.map((t) => t.href) ?? [])])));
  const quiet = inbox.filter((e) => e.waiting === 0 && (inMenu.has(e.href) || e.key === 'concession_award'));

  // Concessions are decided on each student's page and have no list of their own, so the inbox is the list.
  let concessions: PendingConcession[] = [];
  if (waiting.some((e) => e.key === 'concession_award')) {
    // A queue is read in full: the oldest request waits first, and none drops off the end.
    const { data } = await allRows((from, to) =>
      supabase
        .from('concession_award')
        .select('id, created_at, requested_by, concession_scheme(name_en, approver_role), enrolment(student(id, name_en, gr_number))')
        .eq('status', 'pending')
        .order('created_at', { ascending: true })
        .order('id')
        .range(from, to),
    );
    concessions = data.flatMap((a) => {
      const scheme = one(a.concession_scheme);
      const student = one(one(a.enrolment)?.student);
      // The same rule as the count: the scheme names the approving role and nobody approves what
      // they asked for themselves (audit FIN-18); the owner may decide any.
      const mine = role === 'owner' || role === 'super_admin' || (scheme?.approver_role === role && a.requested_by !== frame?.appUser.user_id);
      return student && mine ? [{ id: a.id, studentId: student.id, studentName: student.name_en, grNumber: student.gr_number, scheme: scheme?.name_en ?? 'Concession' }] : [];
    });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Approvals inbox"
        description="Everything that is waiting for your decision, in one place. Open a row to see the details and decide."
      />

      {inbox.length === 0 ? (
        <EmptyState
          icon={Inbox}
          title="Nothing comes to you for approval"
          description="Requests that need a decision go to the people who can take it. None of them are routed to your role."
          data-testid="inbox-not-an-approver"
        />
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                Waiting for you
                <Badge variant={total > 0 ? 'default' : 'outline'} data-testid="inbox-total">
                  {total}
                </Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {waiting.length === 0 ? (
                <p className="flex items-center gap-2 px-6 pb-6 text-sm text-muted-foreground" data-testid="inbox-all-clear">
                  <CheckCircle2 className="h-4 w-4 text-success" aria-hidden />
                  Nothing is waiting for you.
                </p>
              ) : (
                <ul className="divide-y border-t" data-testid="inbox-waiting">
                  {waiting.map((e) => (
                    <QueueRow key={e.key} entry={e} />
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {concessions.length > 0 ? (
            <Card id="concessions">
              <CardHeader>
                <CardTitle className="text-base">Fee concessions to decide</CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <ul className="divide-y border-t" data-testid="inbox-concessions">
                  {concessions.map((c) => (
                    <li key={c.id}>
                      <Link href={`/students/${c.studentId}#concessions`} className="flex items-center gap-3 px-6 py-3 text-sm hover:bg-muted/50">
                        <span className="min-w-0 flex-1">
                          <span className="font-medium">{c.studentName}</span>
                          {c.grNumber ? <span className="text-muted-foreground"> · {c.grNumber}</span> : null}
                          <span className="block text-xs text-muted-foreground">{c.scheme}</span>
                        </span>
                        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                      </Link>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ) : null}

          {quiet.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Nothing waiting</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="mb-3 text-sm text-muted-foreground">These also come to you when someone raises one.</p>
                <ul className="flex flex-wrap gap-2" data-testid="inbox-quiet">
                  {quiet.map((e) => (
                    <li key={e.key}>
                      {e.key === 'concession_award' ? (
                        <span className="inline-flex rounded-full border px-3 py-1 text-xs text-muted-foreground">{e.label}</span>
                      ) : (
                        <Link href={e.href} className="inline-flex rounded-full border px-3 py-1 text-xs text-muted-foreground hover:border-primary/40 hover:text-foreground">
                          {e.label}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ) : null}
        </>
      )}
    </div>
  );
}

function QueueRow({ entry }: { entry: InboxEntry }) {
  const since = waitingSince(entry.oldestAt);
  return (
    <li>
      <Link href={entry.href} className="flex items-center gap-4 px-6 py-3.5 hover:bg-muted/50" data-testid={`inbox-queue-${entry.key}`}>
        <span className="tabular flex h-9 min-w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 px-2 text-sm font-semibold text-primary" data-testid={`inbox-count-${entry.key}`}>
          {entry.waiting}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{entry.label}</span>
          <span className="block text-xs text-muted-foreground">
            {entry.what}
            {since ? ` · oldest waiting ${since}` : ''}
          </span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      </Link>
    </li>
  );
}
