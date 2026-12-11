import { supabaseServer } from '@/lib/supabase/server';
import { LatestOnlyNote } from '@/components/ui/latest-only-note';
import { ReminderList, type ReminderRow } from './reminder-list';

export const metadata = { title: 'Reminders' };

function one<T>(v: T | T[] | null): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : v;
}

const SHOWN = 500;

export default async function RemindersPage() {
  const supabase = await supabaseServer();

  // A history, newest first. It grows every morning, so the page shows the latest ones and says so
  // (it used to ask for all of them and silently got the first 1,000).
  const { data: rows } = await supabase
    .from('outbound_message')
    .select('id, reminder_kind, channel, locale, to_phone, template_id, status, failure_code, created_at, admission_enquiry(child_name)')
    .order('created_at', { ascending: false })
    .order('id')
    .limit(SHOWN);

  const reminders: ReminderRow[] = (rows ?? []).map((r) => ({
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
      <LatestOnlyNote shown={reminders.length} limit={SHOWN} what="reminders" />
    </div>
  );
}
