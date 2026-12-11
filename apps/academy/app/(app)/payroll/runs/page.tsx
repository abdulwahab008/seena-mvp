import { Metadata } from 'next';
import { activeCampusFirst } from '@/lib/campus-context';
import { frameCampuses } from '@/lib/frame';
import { getPayrollRuns } from '../actions';
import { RunsDesk } from './runs-desk';

export const metadata: Metadata = {
  title: 'Payroll Runs & Approvals',
};

type SearchParams = { campus?: string };

export default async function PayrollRunsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const campusId = params.campus || null;

  const { data: campuses } = await frameCampuses('name');

  const runs = await getPayrollRuns(campusId);

  return (
    <div className="space-y-6">
      <RunsDesk
        initialRuns={runs}
        campuses={await activeCampusFirst(campuses)}
        selectedCampusId={campusId}
      />
    </div>
  );
}
