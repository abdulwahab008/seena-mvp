import { redirect } from 'next/navigation';
import { todayPk } from '@/lib/dates';
import { PageHeader } from '@/components/ui/page-header';
import { OpeningBalanceForm } from './balance-form';
import { frameActor } from '@/lib/frame';

export const metadata = { title: 'Previous dues' };

// Who import_opening_balances() allows.
const ROLES = ['super_admin', 'owner', 'accountant'];

export const dynamic = 'force-dynamic';

export default async function OpeningBalancesPage() {
  const actor = await frameActor();
  if (!actor || !ROLES.includes(actor.role)) redirect('/fees/challans');

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader title="Previous dues" description="Moving from another system? Bring over what each student owes today, in one go." />
      <ol className="space-y-2 rounded-lg border bg-card p-5 text-sm">
        <li>
          <span className="font-medium">1. Import your students first</span>, so each GR number belongs to a student in this campus.
        </li>
        <li>
          <span className="font-medium">2. Download the template</span>{' '}
          <a href="/fees/opening-balances/template" className="font-medium underline">
            previous-dues-template.csv
          </a>{' '}
          and put each student&apos;s GR number and the total they owe, in rupees. Leave out students who owe nothing.
        </li>
        <li>
          <span className="font-medium">3. Save it and upload it.</span> An Excel file or a CSV file both work. You see every row before anything is saved, and uploading the same file again never bills anyone twice.
        </li>
      </ol>
      <OpeningBalanceForm today={todayPk()} />
    </div>
  );
}
