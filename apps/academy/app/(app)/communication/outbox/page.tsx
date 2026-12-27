import { Metadata } from 'next';
import { activeCampusFirst } from '@/lib/campus-context';
import { outboxSettings } from '@/lib/comm/outbox-settings';
import { frameActor, frameCampuses } from '@/lib/frame';
import { getOutboxMessages, getOutboxStats } from '../actions';
import { OutboxDesk } from './outbox-desk';

export const metadata: Metadata = {
  title: 'Outbound Message Outbox',
};

type SearchParams = { campus?: string; status?: string; channel?: string };

export default async function CommunicationOutboxPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const campusId = params.campus || null;

  const { data: campuses } = await frameCampuses('name');

  const actor = await frameActor();
  const [messages, stats, channels] = await Promise.all([
    getOutboxMessages({ campusId, status: params.status, channel: params.channel }),
    getOutboxStats(campusId),
    actor ? outboxSettings(actor.tenantId) : { sms: false, email: false },
  ]);

  return (
    <div className="space-y-6">
      <OutboxDesk
        channels={channels}
        initialMessages={messages}
        initialStats={stats}
        campuses={await activeCampusFirst(campuses)}
        selectedCampusId={campusId}
      />
    </div>
  );
}
