import Link from '@/components/app-link';
import { Bell } from 'lucide-react';
import { supabaseServer } from '@/lib/supabase/server';
import { formatDateTimePk } from '@/lib/dates';
import { PageHeader } from '@/components/ui/page-header';
import { EmptyState } from '@/components/ui/empty-state';
import { Card, CardContent } from '@/components/ui/card';
import { ActionButton } from '@/components/spec-form';
import { markAllNotificationsRead } from './actions';
import { Pager } from '@/components/ui/list-controls';
import { listHref } from '@/lib/list-controls';
import { readPage } from '@/lib/supabase/read-page';

export const metadata = { title: 'Notifications' };

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const sp = await searchParams;
  const supabase = await supabaseServer();
  // Every notification, newest first, a page at a time (audit UX-07). "Mark all as read" looks at all
  // of them, not only at the page shown.
  const [{ rows: notes, window }, { count: unread }] = await Promise.all([
    readPage(
      (from, to) =>
        supabase
          .from('user_notification')
          .select('id, title, body, link, created_at, read_at', { count: 'exact' })
          .order('created_at', { ascending: false })
          .order('id')
          .range(from, to),
      sp.page,
    ),
    supabase.from('user_notification').select('id', { count: 'exact', head: true }).is('read_at', null),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications"
        description="Messages the school sends you inside the app, such as your invigilation duties and finished exports."
        actions={(unread ?? 0) > 0 ? <ActionButton label="Mark all as read" action={markAllNotificationsRead} testId="mark-all-read" /> : undefined}
      />
      {notes.length === 0 ? (
        <EmptyState icon={Bell} title="No notifications yet" description="When the school sends you something, it shows up here." />
      ) : (
        <Card>
          <CardContent className="divide-y p-0" data-testid="notification-list">
            {notes.map((n) => (
              <div key={n.id} className="flex gap-3 px-4 py-3 text-sm" data-unread={n.read_at ? undefined : 'true'}>
                <span className={n.read_at ? 'mt-1.5 h-2 w-2 shrink-0' : 'mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary'} aria-label={n.read_at ? undefined : 'Unread'} />
                <div className="min-w-0 space-y-0.5">
                  <p className={n.read_at ? 'text-muted-foreground' : 'font-medium'}>
                    {n.link ? (
                      <Link href={n.link} className="hover:underline">
                        {n.title}
                      </Link>
                    ) : (
                      n.title
                    )}
                  </p>
                  {n.body ? <p className="text-muted-foreground">{n.body}</p> : null}
                  <p className="text-xs text-muted-foreground">{formatDateTimePk(n.created_at)}</p>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      <Pager window={window} what="notifications" hrefFor={(p) => listHref('/notifications', sp, { page: p > 1 ? String(p) : undefined })} />
    </div>
  );
}
