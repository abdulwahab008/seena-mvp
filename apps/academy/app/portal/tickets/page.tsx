import Link from '@/components/app-link';
import { supabaseServer } from '@/lib/supabase/server';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { NewTicketDialog } from './new-ticket-dialog';
import { AlertCircle, CheckCircle2, Clock, MessageSquare, ChevronRight } from 'lucide-react';
import { formatDatePk } from '@/lib/dates';
import { getLang } from '@/lib/i18n/server';
import { t, tCode } from '@/lib/i18n/messages';
import { portalTitle } from '@/lib/portal/page-title';

export const generateMetadata = portalTitle('nav.tickets');

export default async function PortalTicketsPage() {
  const lang = await getLang();
  const supabase = await supabaseServer();

  // Get current guardian's students to allow selecting child
  const { data: students } = await supabase
    .from('student')
    .select('id, name_en, gr_number, campus_id')
    .order('name_en');

  // Fallback campus ID
  const campusId = students?.[0]?.campus_id || '99999999-9999-9999-9999-999999999999';

  // Query tickets created by or visible to this parent via RLS
  const { data: tickets } = await supabase
    .from('support_ticket')
    .select(`
      id,
      ticket_no,
      category,
      status,
      subject,
      created_at,
      sla_due_at,
      breached_at,
      resolved_at,
      student:student_id(name_en, gr_number)
    `)
    .order('created_at', { ascending: false });

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">{t(lang, 'tickets.title')}</h2>
          <p className="text-sm text-muted-foreground">
            {t(lang, 'tickets.intro')}
          </p>
        </div>
        <NewTicketDialog campusId={campusId} students={students || []} lang={lang} />
      </div>

      {!tickets || tickets.length === 0 ? (
        <Card className="border-dashed py-12 text-center">
          <CardContent className="space-y-3">
            <MessageSquare className="mx-auto h-10 w-10 text-muted-foreground/60" />
            <div className="text-base font-medium">{t(lang, 'tickets.emptyTitle')}</div>
            <p className="text-sm text-muted-foreground max-w-sm mx-auto">
              {t(lang, 'tickets.emptyHelp')}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {tickets.map((ticket) => {
            const isBreached = !!ticket.breached_at && ticket.status !== 'resolved';
            return (
              <Link key={ticket.id} href={`/portal/tickets/${ticket.id}`}>
                <Card className="hover:border-primary/50 transition-colors cursor-pointer">
                  <CardContent className="p-4 sm:p-5 flex items-center justify-between gap-4">
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded bg-muted">
                          {ticket.ticket_no}
                        </span>
                        <Badge variant="outline" className="capitalize text-xs">
                          {tCode(lang, 'tickets.category', ticket.category)}
                        </Badge>
                        <Badge
                          variant={
                            ticket.status === 'resolved'
                              ? 'default'
                              : ticket.status === 'in_progress'
                              ? 'info'
                              : 'outline'
                          }
                          className="capitalize text-xs"
                        >
                          {tCode(lang, 'tickets.status', ticket.status)}
                        </Badge>
                        {isBreached && (
                          <Badge variant="destructive" className="text-xs gap-1">
                            <AlertCircle className="h-3 w-3" />
                            {t(lang, 'tickets.overdue')}
                          </Badge>
                        )}
                      </div>

                      <h3 className="font-semibold text-base text-foreground truncate">
                        {ticket.subject}
                      </h3>

                      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                        {ticket.student && (
                          <span>
                            {t(lang, 'tickets.child', { name: (ticket.student as any).name_en, gr: String((ticket.student as any).gr_number) })}
                          </span>
                        )}
                        <span>
                          {t(lang, 'tickets.raised', { date: formatDatePk(ticket.created_at) })}
                        </span>
                        {ticket.status !== 'resolved' && (
                          <span className="flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {t(lang, 'tickets.slaDue', { date: formatDatePk(ticket.sla_due_at) })}
                          </span>
                        )}
                      </div>
                    </div>

                    <ChevronRight className="h-5 w-5 text-muted-foreground shrink-0 rtl:rotate-180" />
                  </CardContent>
                </Card>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
