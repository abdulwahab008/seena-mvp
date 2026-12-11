import { Video } from 'lucide-react';
import { supabaseServer } from '@/lib/supabase/server';
import { EmptyState } from '@/components/ui/empty-state';
import { formatDateTimePk } from '@/lib/dates';
import { Badge } from '@/components/ui/badge';
import { JoinButton } from './join-button';

export const metadata = { title: 'Live classes' };

export const dynamic = 'force-dynamic';

export default async function StudentLiveClassesPage() {
  const supabase = await supabaseServer();
  const { data: classes } = await supabase.rpc('my_live_classes');
  const now = Date.now();
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold tracking-tight">Live classes</h1>
        <p className="text-sm text-muted-foreground">Online classes your teachers schedule. Join from here when a class starts.</p>
      </div>
      {(classes ?? []).length === 0 && <EmptyState icon={Video} title="No live classes scheduled." description="They appear here as soon as a teacher adds one." />}
      <ul className="space-y-2">
        {(classes ?? []).map((c) => {
          const start = Date.parse(c.starts_at);
          const open = now >= start - 15 * 60_000 && now <= start + c.duration_min * 60_000;
          return (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3" data-testid="student-live-class">
              <div>
                <p className="font-medium">{c.title}</p>
                <p className="text-xs text-muted-foreground">
                  {c.subject ? `${c.subject} · ` : ''}
                  {formatDateTimePk(c.starts_at)} · {c.duration_min} minutes
                </p>
              </div>
              {c.cancelled ? (
                <Badge variant="outline">Cancelled</Badge>
              ) : c.joined && !open ? (
                <Badge variant="success">Attended</Badge>
              ) : open ? (
                <JoinButton id={c.id} />
              ) : (
                <Badge variant="outline">{now < start ? 'Opens 15 minutes before' : 'Missed'}</Badge>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
