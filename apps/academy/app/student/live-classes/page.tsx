import { Video } from 'lucide-react';
import { supabaseServer } from '@/lib/supabase/server';
import { EmptyState } from '@/components/ui/empty-state';
import { formatDateTimePk } from '@/lib/dates';
import { Badge } from '@/components/ui/badge';
import { JoinButton } from './join-button';
import { getLang } from '@/lib/i18n/server';
import { t } from '@/lib/i18n/messages';
import { portalTitle } from '@/lib/portal/page-title';

export const generateMetadata = portalTitle('nav.liveClasses');

export const dynamic = 'force-dynamic';

export default async function StudentLiveClassesPage() {
  const lang = await getLang();
  const supabase = await supabaseServer();
  const { data: classes } = await supabase.rpc('my_live_classes');
  const now = Date.now();
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold tracking-tight">{t(lang, 'nav.liveClasses')}</h1>
        <p className="text-sm text-muted-foreground">{t(lang, 'student.live.intro')}</p>
      </div>
      {(classes ?? []).length === 0 && <EmptyState icon={Video} title={t(lang, 'student.live.none')} description={t(lang, 'student.live.noneHint')} />}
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
                  {formatDateTimePk(c.starts_at)} · {t(lang, 'student.live.length', { minutes: String(c.duration_min) })}
                </p>
              </div>
              {c.cancelled ? (
                <Badge variant="outline">{t(lang, 'student.live.cancelled')}</Badge>
              ) : c.joined && !open ? (
                <Badge variant="success">{t(lang, 'student.live.attended')}</Badge>
              ) : open ? (
                <JoinButton id={c.id} lang={lang} />
              ) : (
                <Badge variant="outline">{now < start ? t(lang, 'student.live.opensBefore') : t(lang, 'student.live.missed')}</Badge>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
