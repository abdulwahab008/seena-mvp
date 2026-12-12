import { supabaseServer } from '@/lib/supabase/server';
import { Pager } from '@/components/ui/list-controls';
import { listHref } from '@/lib/list-controls';
import { readPage } from '@/lib/supabase/read-page';
import { ReminderList, type ReminderRow } from './reminder-list';

export const metadata = { title: 'Reminders' };

function one<T>(v: T | T[] | null): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : v;
}

type Search = { page?: string };

export default async function RemindersPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const supabase = await supabaseServer();

  // A history, newest first, a page at a time (audit UX-07). It grows every morning; it used to ask
  // for all of it and silently get the first 1,000, then showed the latest 500.
  const { rows, window } = await readPage(
    (from, to) =>
      supabase
        .from('outbound_message')
        .select('id, reminder_kind, channel, locale, to_phone, template_id, status, failure_code, created_at, admission_enquiry(child_name)', { count: 'exact' })
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to),
    sp.page,
  );

  const reminders: ReminderRow[] = rows.map((r) => ({
    id: r.id,
    childName: one(r.admission_enquiry)?.child_name ?? 'Unknown',
    reminderKind: r.reminder_kind,
    channel: r.channel,
    locale: r.locale,
    toPhone: r.to_phone,
    templateId: r.template_id,
    status: r.status,
    failureCode: r.failure_code,
    createdAt: r.created_at,
  }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Reminders</h1>
        <p className="text-sm text-muted-foreground">
          Follow-up and appointment reminders are queued automatically every morning and sent by SMS.
          Use the buttons to queue them now.
        </p>
      </div>
      <ReminderList reminders={reminders} />
      <Pager window={window} what="reminders" hrefFor={(p) => listHref('/admissions/reminders', sp, { page: p > 1 ? String(p) : undefined })} />
    </div>
  );
}
