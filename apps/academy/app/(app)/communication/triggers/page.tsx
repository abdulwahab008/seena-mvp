import { getTriggerRulesData } from './actions';
import { TriggerRulesDesk } from './trigger-rules-desk';

export const metadata = {
  title: 'Event-Triggered Message Rules',
  description: 'Automated trigger rules for attendance absence notifications, overdue fee escalation, and decoupled outbox enqueueing.',
};

export default async function TriggerRulesPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const data = await getTriggerRulesData((await searchParams).page);

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <TriggerRulesDesk initialData={data} />
    </div>
  );
}
