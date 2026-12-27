import { supabaseServer } from '@/lib/supabase/server';
import { formatTimePk, toPkDate, SCHOOL_TIME_ZONE } from '@/lib/dates';
import { getLang } from '@/lib/i18n/server';
import { localeFor, t, tCode } from '@/lib/i18n/messages';
import { portalTitle } from '@/lib/portal/page-title';

export const generateMetadata = portalTitle('nav.calendar');

export default async function PortalCalendarPage() {
  const lang = await getLang();
  const dateLocale = lang === 'ur' ? localeFor(lang) : 'en-GB';
  const supabase = await supabaseServer();
  const client = supabase;

  // Query effective events for active children's campuses (RLS enforced)
  const { data: events } = await client
    .from('v_effective_campus_events')
    .select('*')
    .eq('is_cancelled', false)
    .order('starts_at', { ascending: true });

  const activeEvents = (events ?? []).flatMap((event) =>
    event.starts_at ? [{ ...event, starts_at: event.starts_at, ends_at: event.ends_at ?? event.starts_at }] : [],
  );

  return (
    <div className="space-y-6">
      <div className="border-b pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">{t(lang, 'calendar.title')}</h2>
          <p className="text-sm text-muted-foreground">
            {t(lang, 'calendar.intro')}
          </p>
        </div>
      </div>

      {activeEvents.length === 0 ? (
        <div className="p-8 text-center rounded-lg border bg-card text-muted-foreground">
          <p className="text-sm font-medium">{t(lang, 'calendar.empty')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {activeEvents.map((ev, idx) => {
            const isHoliday = ev.event_type === 'holiday';
            const isExam = ev.event_type === 'exam';
            const isPtm = ev.event_type === 'ptm';

            return (
              <div
                key={`${ev.event_id}-${idx}`}
                className={`p-5 rounded-lg border bg-card text-card-foreground shadow-sm space-y-2.5 ${
                  isHoliday ? 'border-destructive/30 bg-destructive-muted/20' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1">
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold uppercase tracking-wider ${
                        isHoliday
                          ? 'bg-destructive-muted text-destructive'
                          : isExam
                          ? 'bg-info-muted text-info'
                          : isPtm
                          ? 'bg-primary-muted text-primary'
                          : 'bg-muted text-muted-foreground'
                      }`}
                    >
                      {tCode(lang, 'calendar.type', ev.event_type)}
                    </span>
                    <h3 className="font-semibold text-base text-foreground flex items-center gap-1.5">
                      {ev.title}
                      {ev.hijri_label && (
                        <span className="text-xs px-1.5 py-0.5 rounded font-normal bg-warning-muted text-foreground">
                          {ev.hijri_label}
                        </span>
                      )}
                    </h3>
                  </div>
                </div>

                <div className="text-xs text-muted-foreground flex items-center gap-2">
                  <span>📅</span>
                  <span>
                    {new Date(ev.starts_at).toLocaleDateString(dateLocale, {
                      timeZone: SCHOOL_TIME_ZONE,
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })}
                    {toPkDate(new Date(ev.ends_at)) !== toPkDate(new Date(ev.starts_at)) && (
                      <span>
                        {' '}
                        {t(lang, 'common.to')}{' '}
                        {new Date(ev.ends_at).toLocaleDateString(dateLocale, {
                          timeZone: SCHOOL_TIME_ZONE,
                          weekday: 'short',
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric',
                        })}
                      </span>
                    )}
                  </span>
                  <span>•</span>
                  <span>{ev.is_all_day ? t(lang, 'calendar.allDay') : formatTimePk(ev.starts_at)}</span>
                </div>

                {ev.description && (
                  <p className="text-xs text-muted-foreground whitespace-pre-line pt-1">
                    {ev.description}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
